// Exercise the shipped WatchEditor in a disposable Chrome profile with the real local compiler.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { withChromePage } from './chrome-page.ts';
import { callBridge } from '../server/bridge.ts';
import { garmin } from '../server/garmin.ts';
import type { WirelessTransport } from '../server/garmin-wireless.ts';
import { scene } from '../src/watch/scene.ts';
import { defaultGrid } from '../src/watch/grid.ts';
import { parseDesign, serialiseDesign } from '../src/watch/design-file.ts';
import { readPrgDesign } from '../src/watch/prg-design.ts';
import type { WatchMapping } from '../shared/scene.ts';
import { bluetoothProducts } from '../shared/wireless-sync.ts';

const native = async (operation: 'add' | 'label-text', payload: unknown) =>
    (await callBridge<WatchMapping>(operation, payload)).scene;
let face = await native('add', { scene: { ...scene, name: 'Trail' }, source: 'steps', options: { icon: true, graph: true } });
face = await native('add', { scene: face, source: 'label' });
const id = (source: string) => face.elements.find(element => element.source === source)!.id;
face = await native('label-text', { scene: face, elementId: id('label'), text: '@BACKGROUND@' });
face = (await callBridge<WatchMapping>('refresh-fonts', { scene: face })).scene;
const sourceFile = serialiseDesign({ scene: face, grid: defaultGrid });
const downloads = await mkdtemp(join(tmpdir(), 'deets-editor-downloads-'));
const watch = { id: '967109af-e6f4-43dc-a515-bdccfac20d62', name: 'Workflow Garmin' };
const product = bluetoothProducts[face.device]![0];
let sentProgramme: Buffer | undefined;
const wirelessTransport: WirelessTransport = {
    build: async () => {},
    start(args) {
        return {
            exit: Promise.resolve(0),
            async *events() {
                if (args[0] === 'scan') {
                    yield { event: 'watches', value: [watch] };
                    return;
                }
                assert.equal(args[0], 'send');
                assert.equal(args[1], watch.id);
                assert.equal(args[3], 'pair');
                yield { event: 'ready', value: { product, unit: 213, firmware: '27.18' } };
                assert.ok(sentProgramme?.length);
                yield { event: 'progress', value: sentProgramme.length };
                yield { event: 'result', value: { syncAcknowledged: true, faceNames: [] } };
            },
            sendProgramme(programme) { sentProgramme = programme; },
            dispose: async () => {},
        };
    },
};
const server = await createServer({
    configFile: false,
    plugins: [react(), garmin(wirelessTransport)],
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
});
try {
    await server.listen();
    const address = server.httpServer!.address();
    assert(address && typeof address === 'object');
    const url = 'http://127.0.0.1:' + address.port;
    await withChromePage(url, async (cdp, primaryTab) => {
        let session = primaryTab;
        async function evaluate(expression: string) {
            const reply = await cdp.request('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, session);
            const result = reply.result as { value?: unknown; description?: string };
            if (reply.exceptionDetails) throw new Error(result.description ?? expression);
            return result.value;
        }
        async function waitFor(expression: string, timeout = 20_000) {
            const until = Date.now() + timeout;
            while (Date.now() < until) {
                if (await evaluate("Boolean(" + expression + ")")) return;
                await delay(40);
            }
            throw new Error('Timed out waiting for ' + expression + ' ' +
                await evaluate(`[...document.querySelectorAll('[role="alert"]')].map(e=>e.textContent).join(' ')`));
        }
        const query = (selector: string) => 'document.querySelector(' + JSON.stringify(selector) + ')';
        const label = (name: string) => 'button[aria-label="' + name + '"]';
        const byText = (name: string, scope = 'document') =>
            `[...${scope}.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(name)})`;
        async function clickElement(expression: string) {
            await waitFor(`Boolean((${expression}) && !(${expression}).disabled)`);
            await evaluate(`(${expression}).click()`);
        }
        const click = (selector: string) => clickElement(query(selector));
        const textButton = (name: string) => clickElement(byText(name));
        async function chooseView(pane: string, view: string) {
            await click(`#${pane}-filter`);
            await click(`#${pane}-view-${view}`);
        }
        async function fill(selector: string, value: string) {
            await evaluate(`(() => { const input = ${query(selector)};
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
                input.dispatchEvent(new Event('input', {bubbles:true})); })()`);
        }
        async function save(name: string) {
            await click(label('Save design'));
            await fill('#saved-design-name', name);
            await click('dialog button[type=submit]');
            await waitFor("!document.querySelector('dialog[open]')");
        }
        async function importFile(filename: string, bytes: Buffer) {
            await click(label('Import design'));
            await evaluate(`(() => {
                const transfer = new DataTransfer();
                transfer.items.add(new File([Uint8Array.from(atob(${JSON.stringify(bytes.toString('base64'))}), c=>c.charCodeAt(0))], ${JSON.stringify(filename)}));
                const input = document.querySelector('.design-transfer input');
                input.files = transfer.files;
                input.dispatchEvent(new Event('change', {bubbles:true}));
            })()`);
            await waitFor(`${query('.design-transfer')}?.getAttribute('aria-busy')==='false' && [...document.querySelectorAll('.file-action-notices [role=status]')].some(e=>e.textContent.startsWith('Imported '))`);
        }
        let sequence = 0;
        async function download(suffix: string, start: () => Promise<void>) {
            const directory = join(downloads, String(++sequence));
            await mkdir(directory);
            await cdp.request('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
            await start();
            const deadline = Date.now() + 140_000;
            while (Date.now() < deadline) {
                const name = (await readdir(directory)).find(file => file.endsWith(suffix));
                if (name) return { name, bytes: await readFile(join(directory, name)) };
                const error = await evaluate(`${query('.file-action-notices [role=alert]')}?.textContent`);
                if (error) throw new Error(String(error));
                await delay(100);
            }
            throw new Error('Missing download ' + suffix);
        }
        async function backup() {
            await click(label('Save design'));
            const file = await download('.deets.json', () => textButton('Download editable design'));
            await textButton('Cancel');
            return parseDesign(file.bytes.toString());
        }
        const row = (source: string, control = '.element-choice') => `[data-layer-id="${id(source)}"] ${control}`;
        await save('Baseline');
        await importFile('Trail.deets.json', Buffer.from(sourceFile));
        await waitFor("!document.querySelector('.file-action-notice')");
        await click(row('steps'));
        await chooseView('inspector', 'group');
        await fill('.group-create input', 'Activity');
        await textButton('Create group');
        await click(row('time'));
        await click('.elements-panel input[type=checkbox]');
        await click(row('label'));
        await evaluate(query(row('stepsWeek', '.layer-handle')) + '.focus()');
        await waitFor("document.querySelectorAll('.element-choice[aria-pressed=true]').length===2");
        await fill('.group-create input', 'Clock');
        await textButton('Create group');
        await click(row('time', '.layer-lock'));
        await click(label('Undo'));
        await waitFor(query(row('time', '.layer-lock')) + ".getAttribute('aria-pressed')==='false'");
        await click(label('Redo'));
        await click(label('Add horizontal line'));
        await save('Trail');
        const baseline = await backup();
        assert.deepEqual(baseline.scene, face);
        assert.deepEqual(baseline.layout?.groups.map(g => [g.name, g.elementIds]), [
            ['Activity', [id('steps'), id('stepsIcon')]], ['Clock', [id('time'), id('label')]],
        ]);
        assert.deepEqual(baseline.layout?.lockedIds, [id('time')]);
        assert.ok(Object.keys(baseline.grid.edits ?? {}).length);
        await click(label('Add vertical line'));
        const dirty = await backup();
        assert.notDeepEqual(dirty.grid, baseline.grid);
        await click(label('Saved designs'));
        await click(label('Open Baseline'));
        await waitFor(query('.watch-editor') + ".dataset.page==='editor'");
        await cdp.request('Page.navigate', { url }, session);
        await click(label('Save design'));
        assert.equal(await evaluate(query('#saved-design-name') + '.value'), 'Baseline');
        await textButton('Cancel');
        await click(label('Drafts'));
        await click(label('Restore draft Trail'));
        await waitFor(query('.watch-editor') + ".dataset.page==='editor'");
        assert.deepEqual(await backup(), dirty);
        await save('Trail');
        await click(label('Saved designs'));
        await click(label('Open Trail'));
        await waitFor(query('.watch-editor') + ".dataset.page==='editor'");
        assert.deepEqual(await backup(), dirty);
        async function nudge(source: string, key: string) {
            await click(row(source));
            const shape = query('[data-element-id="' + id(source) + '"]');
            await waitFor(shape);
            await evaluate(shape + ".dispatchEvent(new KeyboardEvent('keydown', { bubbles:true, key:" + JSON.stringify(key) + ' }))');
        }
        await nudge('stepsIcon', 'ArrowRight');
        await nudge('stepsWeek', 'ArrowDown');
        const moved = await backup();
        assert.deepEqual(moved, { ...dirty, scene: { ...dirty.scene, elements: dirty.scene.elements.map(element => {
            if (['steps', 'stepsIcon'].includes(element.source)) return { ...element, x: element.x + 1 };
            if (element.source === 'stepsWeek') return { ...element, y: element.y + 1 };
            return element;
        }) } });
        await click(label('Undo'));
        await click(label('Undo'));
        await evaluate(query('.watch-editor') + ".dispatchEvent(new KeyboardEvent('keydown', { bubbles:true, key:'Escape' }))");
        async function openTrail() {
            await click(label('Saved designs'));
            await click(label('Open Trail'));
            await waitFor(query('.watch-editor') + ".dataset.page==='editor'");
        }
        for (const selection of ['none', 'member', 'group']) {
            if (selection !== 'none') await click(row('label'));
            if (selection === 'group') {
                await chooseView('inspector', 'group');
                await textButton('Select group');
            }
            const count = { none: 0, member: 1, group: 2 }[selection];
            assert.equal(await evaluate("document.querySelectorAll('.element-choice[aria-pressed=true]').length"), count);
            const file = await download('.prg', async () => {
                await click(label('Export Garmin'));
                if (selection === 'member') await click(label('Add horizontal line'));
            });
            if (selection === 'member') {
                const edited = await backup();
                assert.notDeepEqual(edited.grid, dirty.grid);
                await importFile(file.name, file.bytes);
                await click(label('Drafts'));
                await click(label('Restore draft Trail'));
                await waitFor(query('.watch-editor') + ".dataset.page==='editor'");
                assert.deepEqual(await backup(), edited);
            }
            assert.deepEqual(await readPrgDesign(file.bytes), dirty);
            await importFile(file.name, file.bytes);
            assert.deepEqual(await backup(), dirty);
            console.log(`Verified ${selection} selected: ${file.bytes.length} compiled bytes and exact editor re-import.`);
        }
        await textButton('Send to watch');
        await textButton('Scan for watch');
        await click('.wireless-dialog[open] input[type=radio]');
        await textButton('Pair and send');
        await waitFor("[...document.querySelectorAll('dialog[open] [role=status]')].some(e=>e.textContent.includes('Transferred. Installation is unconfirmed.'))", 140_000);
        await click('dialog[open] ' + label('Close'));
        assert.ok(sentProgramme);
        assert.deepEqual(await readPrgDesign(sentProgramme), dirty);
        await importFile('Sent.prg', sentProgramme);
        assert.deepEqual(await backup(), dirty);
        console.log(`Verified Send to watch: ${sentProgramme.length} compiled bytes and exact editor re-import with a simulated Bluetooth transport.`);
        const json = await download('.deets.json', async () => {
            await click(label('Save design'));
            await textButton('Download editable design');
            await textButton('Cancel');
        });
        await importFile(json.name, json.bytes);
        const importNotice = "[...document.querySelectorAll('.file-action-notice')].find(e=>e.textContent.startsWith('Imported '))";
        await clickElement(`(${importNotice})?.querySelector('button')`);
        await waitFor(`!(${importNotice})`);
        assert.deepEqual(await backup(), dirty);
        await openTrail();
        const second = await cdp.request('Target.createTarget', { url });
        const attached = await cdp.request('Target.attachToTarget', { targetId: second.targetId, flatten: true });
        session = String(attached.sessionId);
        await openTrail();
        session = primaryTab;
        await chooseView('document', 'canvas');
        await fill('.watch-background-panel input[type=text]', '#112233');
        await save('Trail');
        session = String(attached.sessionId);
        await chooseView('document', 'canvas');
        await fill('#edge-inset', '24');
        await click(label('Save design'));
        await click('dialog button[type=submit]');
        await waitFor(query('#save-design-error') + "?.textContent.includes('another tab')");
        await textButton('Cancel');
        // Both browser storage and native API requests fail for the rest of this tab's backup check.
        await evaluate(`window.restoreWorkflowStorage = Storage.prototype.setItem;
            Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError') };
            window.fetch = () => Promise.reject(new Error('Native service offline')); true`);
        const offline = await backup();
        assert.deepEqual(offline, { ...dirty, scene: { ...dirty.scene, edgeInset: 24 } });
        await click(label('New design'));
        await textButton('Keep editing');
        await click(label('Save design'));
        await fill('#saved-design-name', 'Trail copy');
        await textButton('Save a copy');
        await waitFor(query('#save-design-error') + "?.textContent.includes('storage is full')");
        await evaluate('Storage.prototype.setItem = window.restoreWorkflowStorage; delete window.restoreWorkflowStorage');
        await textButton('Save a copy');
        await waitFor("!document.querySelector('dialog[open]')");
        const copy = await backup();
        assert.deepEqual(copy, { ...offline, scene: { ...offline.scene, name: 'Trail copy' } });
        session = primaryTab;
        await openTrail();
        assert.deepEqual(await backup(), { ...dirty, scene: { ...dirty.scene, background: 0x112233 } });
        console.log('Verified cross-tab conflict, independent copy and offline editable backup.');
        console.log('Verified editable download, recovery, reload, saved reopen and JSON re-import.');
    });
} finally {
    await server.close();
    await rm(downloads, { recursive: true, force: true });
}
