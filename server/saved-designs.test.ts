import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteSavedDesign, listSavedDesigns, saveDesign, savedDesignPrefix, type SavedDesign, type DesignStorage } from '../src/watch/saved-designs.ts';
import { defaultGrid } from '../src/watch/grid.ts';
import { scene } from '../src/watch/scene.ts';
import { createHistory, recordHistory, redoHistory, undoHistory } from '../src/watch/history.ts';

class MemoryStorage implements DesignStorage {
    records = new Map<string, string>();
    get length() { return this.records.size; }
    key(index: number) { return [...this.records.keys()][index] ?? null; }
    getItem(key: string) { return this.records.get(key) ?? null; }
    setItem(key: string, value: string) { this.records.set(key, value); }
    removeItem(key: string) { this.records.delete(key); }
}
const identity = (record: SavedDesign) => ({ savedDesignId: record.id, savedRevision: record.revision });
const document = () => ({ scene: structuredClone(scene), grid: { ...defaultGrid, visible: true,
    edits: { 'rows-1': .25 }, gaps: { 'rows-1': 12 }, gapMirrors: { 'rows-1': true } } });

test('saved designs persist independent document snapshots across repository reads', async () => {
    const storage = new MemoryStorage();
    const original = document();
    original.scene.nightBackground = 0x102039;
    const saved = await saveDesign(original, undefined, storage);
    assert.deepEqual(listSavedDesigns(storage).designs, [saved]);
    original.scene.name = 'Changed elsewhere';
    original.scene.nightBackground = 0;
    saved.document.grid.edits!['rows-1'] = .5;
    const reopened = listSavedDesigns(storage).designs[0];
    assert.equal(reopened.name, 'Deets');
    assert.equal(reopened.document.scene.nightBackground, 0x102039);
    assert.equal(reopened.document.grid.edits?.['rows-1'], .25);
    assert.equal(reopened.document.grid.gapMirrors?.['rows-1'], true);
});

test('updates retain identity and other records while Save as creates an independent design', async () => {
    const storage = new MemoryStorage();
    const first = await saveDesign(document(), undefined, storage);
    const second = await saveDesign({ ...document(), scene: { ...scene, name: 'Other design' } }, undefined, storage);
    const otherRecord = storage.getItem(savedDesignPrefix + second.id);
    const updated = await saveDesign({ ...document(), scene: { ...scene, name: ' Renamed ' } }, identity(first), storage);
    assert.equal(updated.id, first.id);
    assert.equal(updated.name, 'Renamed');
    assert.equal(updated.document.scene.name, 'Renamed');
    assert.equal(storage.getItem(savedDesignPrefix + second.id), otherRecord);
    assert.equal(listSavedDesigns(storage).designs.length, 2);
    const copy = await saveDesign(updated.document, undefined, storage);
    assert.notEqual(copy.id, first.id);
    assert.equal(listSavedDesigns(storage).designs.length, 3);
    await deleteSavedDesign(updated, storage);
    assert.equal(listSavedDesigns(storage).designs.length, 2);
    await assert.rejects(saveDesign(updated.document, identity(first), storage), /deleted in another tab/);
});

test('invalid names and documents never write browser storage', async () => {
    const storage = new MemoryStorage();
    for (const name of ['', '   ', 'a'.repeat(61)])
        await assert.rejects(saveDesign({ ...document(), scene: { ...scene, name } }, undefined, storage), /name/);
    await assert.rejects(saveDesign({ ...document(), grid: { ...defaultGrid, circumferences: 99 } }, undefined, storage));
    assert.equal(storage.length, 0);
});

test('corrupt records remain intact and cannot be silently overwritten', async () => {
    const storage = new MemoryStorage();
    const key = savedDesignPrefix + 'broken';
    storage.setItem(key, '{');
    const healthy = await saveDesign(document(), undefined, storage);
    assert.deepEqual(listSavedDesigns(storage), { designs: [healthy], damaged: ['broken'] });
    await assert.rejects(saveDesign(document(), { savedDesignId: 'broken' }, storage), /stored data has been kept/);
    assert.equal(storage.getItem(key), '{');
    storage.setItem('another-app', '{');
    await assert.rejects(deleteSavedDesign({ id: 'broken', revision: 'unknown' }, storage), /stored data has been kept/);
    assert.equal(storage.getItem(key), '{');
    assert.deepEqual(listSavedDesigns(storage).designs, [healthy]);
    assert.equal(storage.getItem('another-app'), '{');
});

test('records reject mismatched IDs, invalid dates, scene names and hidden guide settings', async () => {
    const storage = new MemoryStorage();
    const valid = await saveDesign(document(), undefined, storage);
    const key = savedDesignPrefix + valid.id;
    const stored = JSON.parse(storage.getItem(key)!);
    for (const change of [{ id: 'different' }, { updatedAt: 'yesterday' }, { name: 'Mismatched' },
        { document: { ...document(), grid: { ...defaultGrid, visible: false, circumferences: 999 } } }]) {
        const corrupted = JSON.stringify({ ...stored, ...change });
        storage.setItem(key, corrupted);
        assert.deepEqual(listSavedDesigns(storage), { designs: [], damaged: [valid.id] });
        assert.equal(storage.getItem(key), corrupted);
    }
});

test('quota failures preserve saved data and explain how to recover', async () => {
    const storage = new MemoryStorage();
    const saved = await saveDesign(document(), undefined, storage);
    const before = storage.getItem(savedDesignPrefix + saved.id);
    storage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
    await assert.rejects(saveDesign(document(), identity(saved), storage), /storage is full/);
    assert.equal(storage.getItem(savedDesignPrefix + saved.id), before);
});

test('blocked browser storage and invalid record identifiers fail clearly', async () => {
    const storage = new MemoryStorage();
    storage.getItem = () => { throw new DOMException('Blocked', 'SecurityError'); };
    await assert.rejects(saveDesign(document(), { savedDesignId: 'existing' }, storage), /unavailable in this browser/);
    await assert.rejects(deleteSavedDesign({ id: '../other-app', revision: 'unknown' }, storage), /valid saved design/);
});

test('undoing a library open restores the saved identity with its document', async () => {
    const storage = new MemoryStorage();
    const first = await saveDesign({ ...document(), scene: { ...scene, name: 'First design' } }, undefined, storage);
    const second = await saveDesign({ ...document(), scene: { ...scene, name: 'Second design' } }, undefined, storage);
    const history = recordHistory(createHistory({ ...first.document, savedDesignId: first.id }),
        { ...second.document, savedDesignId: second.id });
    const restored = undoHistory(history);
    assert.equal(restored.present.savedDesignId, first.id);
    const edited = { ...restored.present, scene: { ...restored.present.scene, background: 0x123456 } };
    await saveDesign(edited, identity(first), storage);
    assert.deepEqual(listSavedDesigns(storage).designs.find((design) => design.id === second.id), second);
    assert.equal(listSavedDesigns(storage).designs.find((design) => design.id === first.id)!.document.scene.background, 0x123456);
    assert.equal(redoHistory(restored).present.savedDesignId, second.id);
});

test('legacy records gain a revision on update and a stale tab keeps its own editable copy', async () => {
    const storage = new MemoryStorage();
    const first = await saveDesign(document(), {}, storage);
    const key = savedDesignPrefix + first.id;
    const legacy = JSON.parse(storage.getItem(key)!);
    delete legacy.revision;
    storage.setItem(key, JSON.stringify(legacy));
    const opened = listSavedDesigns(storage).designs[0];
    const otherTab = structuredClone(opened.document);
    otherTab.scene.edgeInset = 30;
    const updated = await saveDesign({ ...opened.document, scene: { ...opened.document.scene, background: 0xffffff } }, identity(opened), storage);
    await assert.rejects(saveDesign(otherTab, identity(opened), storage), /Save a copy/);
    const copy = await saveDesign(otherTab, {}, storage);
    assert.notEqual(copy.id, updated.id);
    assert.deepEqual(copy.document, otherTab);
    assert.deepEqual(listSavedDesigns(storage).designs.find((entry) => entry.id === opened.id), updated);
});

test('overlapping updates serialise the revision check and write under the same browser lock', async () => {
    const storage = new MemoryStorage();
    const base = await saveDesign(document(), {}, storage);
    let markHeld!: () => void;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { markHeld = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    const blocker = navigator.locks.request(savedDesignPrefix + base.id, () => {
        markHeld();
        return released;
    });
    await held;
    const queued = Promise.allSettled([5, 10].map((edgeInset) =>
        saveDesign({ ...base.document, scene: { ...base.document.scene, edgeInset } }, identity(base), storage)));
    const locks = await navigator.locks.query();
    release();
    await blocker;
    assert.equal(locks.pending?.filter((lock) => lock.name === savedDesignPrefix + base.id).length, 2);
    const results = await queued;
    const saved = results.filter((result) => result.status === 'fulfilled');
    const conflicts = results.filter((result) => result.status === 'rejected');
    assert.equal(saved.length, 1);
    assert.equal(conflicts.length, 1);
    assert.match(conflicts[0].reason.message, /Save a copy/);
    assert.deepEqual(listSavedDesigns(storage).designs, [saved[0].value]);
});

test('a delete confirmed against an older revision preserves a newer save queued under the same lock', async () => {
    const storage = new MemoryStorage();
    const base = await saveDesign(document(), {}, storage);
    const key = savedDesignPrefix + base.id;
    let markHeld!: () => void;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { markHeld = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    const blocker = navigator.locks.request(key, () => {
        markHeld();
        return released;
    });
    await held;
    const update = saveDesign({ ...base.document, scene: { ...base.document.scene, name: 'Newer save' } }, identity(base), storage);
    const deletion = assert.rejects(deleteSavedDesign(base, storage), /changed or was deleted in another tab/);
    release();
    await blocker;
    const updated = await update;
    await deletion;
    assert.deepEqual(listSavedDesigns(storage).designs, [updated]);
});
