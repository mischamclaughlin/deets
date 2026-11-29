import test from 'node:test';
import assert from 'node:assert/strict';
import { persistDraft, prepareDraftSwitch, readDrafts, removeDraft, writeDraft, draftPrefix } from '../src/watch/draft-recovery.ts';
import { createEditorState, editorHasChanges, reduceEditor } from '../src/watch/editor-document.ts';
import { scene } from '../src/watch/scene.ts';
import { defaultGrid } from '../src/watch/grid.ts';

function memoryStorage() {
    const records = new Map<string, string>();
    return { get length() { return records.size; }, key: (index: number) => [...records.keys()][index] ?? null,
        getItem: (key: string) => records.get(key) ?? null,
        setItem: (key: string, value: string) => { records.set(key, value); }, removeItem: (key: string) => { records.delete(key); } };
}
const draft = { id: 'session-one', updatedAt: '2026-11-02T12:00:00.000Z', savedDesignId: 'saved-one',
    document: { scene, grid: defaultGrid } };

test('independent sessions retain scene, grid, layout and saved association across reload', () => {
    const storage = memoryStorage();
    const layout = { lockedIds: ['time'], groups: [] };
    writeDraft({ ...draft, document: { ...draft.document, layout } }, storage);
    const second = writeDraft({ ...draft, id: 'session-two', updatedAt: '2026-11-02T13:00:00.000Z' }, storage);
    const result = readDrafts(storage);
    assert.equal(result.drafts.length, 2);
    assert.equal(result.drafts[0].id, 'session-two');
    assert.deepEqual(result.drafts[1].document.layout, layout);
    assert.equal(result.drafts[1].savedDesignId, 'saved-one');
    assert.equal(removeDraft(second, storage), true);
    assert.equal(readDrafts(storage).drafts[0].id, 'session-one');
});

test('damaged and oversized recovery records are retained and valid backups stay available', () => {
    const storage = memoryStorage();
    storage.setItem(draftPrefix + 'damaged', '{bad');
    storage.setItem(draftPrefix + 'wrong', JSON.stringify({ version: 1, ...draft }));
    writeDraft(draft, storage);
    assert.equal(readDrafts(storage).drafts.length, 1);
    assert.deepEqual(readDrafts(storage).damaged.sort(), [draftPrefix + 'damaged', draftPrefix + 'wrong']);
    assert.ok(storage.getItem(draftPrefix + 'damaged'));
    assert.throws(() => writeDraft({ ...draft, id: '../invalid' }, storage));
    assert.throws(() => writeDraft({ ...draft, document: { ...draft.document,
        scene: { ...scene, name: 'x'.repeat(1024 * 1024) } } }, storage));
});

test('storage write failures preserve previous backup', () => {
    const storage = memoryStorage();
    const session = { id: draft.id };
    const changed = { ...draft, document: { ...draft.document, scene: { ...scene, name: 'Changed' } } };
    persistDraft(session, draft, storage);
    const full = { ...storage, setItem: () => { throw new Error('Storage full'); } };
    assert.throws(() => persistDraft(session, changed, full));
    assert.equal(readDrafts(storage).drafts[0].document.scene.name, scene.name);
    persistDraft(session, changed, storage);
    assert.equal(storage.length, 1);
    assert.deepEqual(readDrafts(storage).drafts[0].document, changed.document);
});

test('recovering a saved draft stays dirty, rejects old edits and can be undone', () => {
    const saved = reduceEditor(createEditorState(scene), { type: 'save', id: 'saved-one', name: scene.name });
    const recovered = reduceEditor(saved, { type: 'recover', document: { ...draft.document, savedDesignId: 'saved-one' } });
    assert.equal(editorHasChanges(recovered), true);
    assert.equal(recovered.history.present.savedDesignId, 'saved-one');
    assert.equal(reduceEditor(recovered, { type: 'edit', change: () => saved.history.present }, saved.generation), recovered);
    assert.equal(reduceEditor(recovered, { type: 'undo' }).history.present, saved.history.present);
    assert.equal(editorHasChanges(reduceEditor(recovered, { type: 'save', id: 'saved-one', name: scene.name })), false);
});

test('switching to a clean save or importing a file keeps dirty work in a separate recovery session', () => {
    const storage = memoryStorage();
    const outgoing = { document: draft.document, savedDesignId: draft.savedDesignId, savedRevision: 'opened-revision' };
    const imported = { document: { ...draft.document, scene: { ...scene, name: 'Imported' } } };
    const next = prepareDraftSwitch({ id: 'tab-one' }, outgoing, undefined, storage);
    assert.notEqual(next.id, 'tab-one');
    persistDraft(next, undefined, storage); // Clean destination has nothing to auto-back up.
    assert.deepEqual(readDrafts(storage).drafts.map(({ document, savedRevision }) => [document, savedRevision]),
        [[outgoing.document, outgoing.savedRevision]]);
    const importedSession = prepareDraftSwitch(next, { document: draft.document }, imported, storage);
    assert.deepEqual(readDrafts(storage).drafts.find(({ id }) => id === importedSession.id)?.document, imported.document);
    assert.deepEqual(readDrafts(storage).drafts.find(({ id }) => id === next.id)?.document, outgoing.document);
});

test('failed switch retains the active session and original recovery source', () => {
    const storage = memoryStorage();
    writeDraft(draft, storage);
    const current = { document: { ...draft.document, scene: { ...scene, name: 'Current edits' } } };
    const originalSet = storage.setItem;
    storage.setItem = (key, value) => {
        if (!key.startsWith(`${draftPrefix}active.`)) throw new Error('Full');
        originalSet(key, value);
    };
    assert.throws(() => prepareDraftSwitch({ id: 'active' }, current, draft, storage), /Download editable design/);
    assert.deepEqual(readDrafts(storage).drafts.find(({ id }) => id === 'active')?.document, current.document);
    assert.deepEqual(readDrafts(storage).drafts.find(({ id }) => id === draft.id)?.document, draft.document);
});

test('finishing restoration removes only the draft checkpoint selected before preparation', async () => {
    const storage = memoryStorage();
    const source = { id: 'source-tab' };
    persistDraft(source, draft, storage);
    const selected = readDrafts(storage).drafts[0];
    let finishPreparation!: () => void;
    const preparation = new Promise<void>((resolve) => { finishPreparation = resolve; });
    const restore = preparation.then(() => {
        prepareDraftSwitch({ id: 'restoring-tab' }, undefined, selected, storage);
        return removeDraft(selected, storage);
    });

    const newer = { ...draft.document, scene: { ...scene, name: 'Edited during restore' } };
    persistDraft(source, { ...draft, document: newer }, storage);
    finishPreparation();

    assert.equal(await restore, false);
    const drafts = readDrafts(storage).drafts;
    assert.equal(drafts.length, 2);
    assert.deepEqual(drafts.find(({ id }) => id === source.id)?.document, newer);
    assert.deepEqual(drafts.find(({ id }) => id === 'restoring-tab')?.document, selected.document);
});

test('a legacy draft can be consumed only while its exact stored version matches', () => {
    const storage = memoryStorage();
    const key = draftPrefix + draft.id;
    storage.setItem(key, JSON.stringify({ version: 1, ...draft }));
    const selected = readDrafts(storage).drafts[0];
    const updated = { ...draft, document: { ...draft.document, scene: { ...scene, name: 'Changed' } } };
    storage.setItem(key, JSON.stringify({ version: 1, ...updated }));

    assert.equal(removeDraft(selected, storage), false);
    const latest = readDrafts(storage).drafts[0];
    assert.deepEqual(latest.document, updated.document);
    assert.equal(removeDraft(latest, storage), true);
});
