// Exercise the shipped WatchEditor in a disposable Chrome profile.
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
import { elementName } from '../src/watch/element-name.ts';
import { devices, type WatchMapping } from '../shared/scene.ts';
import { bluetoothProducts } from '../shared/wireless-sync.ts';

const signed = !process.argv.includes('--unsigned');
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
                yield { event: 'result', value: { syncAcknowledged: true, faceIDs: [] } };
            },
            sendProgramme(programme) { sentProgramme = programme; },
            dispose: async () => {},
        };
    },
};
const server = await createServer({
    configFile: false,
    plugins: [react(), garmin(signed ? wirelessTransport : undefined)],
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
        const setInput = (selector: string, value: string) => `{
                const input = ${query(selector)};
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
                input.dispatchEvent(new Event('input', {bubbles:true}));
            }`;
        async function fill(selector: string, value: string) {
            await evaluate(`(() => ${setInput(selector, value)})()`);
        }
        async function chooseOption(selector: string, name: string) {
            await waitFor(`${query(selector)} && [...${query(selector)}.options].some(option => option.textContent.trim() === ${JSON.stringify(name)})`);
            await evaluate(`(() => { const select = ${query(selector)};
                select.value = [...select.options].find(option => option.textContent.trim() === ${JSON.stringify(name)}).value;
                select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        }
        async function commitValue(selector: string, value: string) {
            await waitFor(query(selector));
            await evaluate(query(selector) + '.focus()');
            await fill(selector, value);
            await evaluate(query(selector) + ".dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))");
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
            const quickPollUntil = Date.now() + 250;
            const deadline = Date.now() + 140_000;
            while (Date.now() < deadline) {
                const files = await readdir(directory);
                const name = files.find(file => file.endsWith(suffix));
                if (name && !files.some(file => file.endsWith('.crdownload'))) {
                    // Chrome can reserve the final filename with an empty placeholder.
                    const bytes = await readFile(join(directory, name)).catch((error: NodeJS.ErrnoException) => {
                        if (error.code !== 'ENOENT') throw error;
                        return undefined;
                    });
                    if (bytes?.length) return { name, bytes };
                }
                const error = await evaluate(`${query('.file-action-notices [role=alert]')}?.textContent`);
                if (error) throw new Error(String(error));
                // Editable backups usually finish immediately. Poll less often for slower downloads.
                await delay(Date.now() < quickPollUntil ? 10 : 100);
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

        await chooseView('document', 'elements');
        const library = '#sidebar-elements .element-library-launcher';
        const elementSearch = library + ' input[type="search"]';
        const librarySections = `[...document.querySelectorAll('${library} .library-section-sidebar')]`;
        const visibleRows = `[...document.querySelectorAll('${library} details[open] .compact-library-row')]`;
        const weatherGroup = `${librarySections}.find(section => section.querySelector('summary').textContent.includes('Weather & sun'))`;
        await waitFor(query(elementSearch));
        if (await evaluate(`(${weatherGroup}).open`)) await clickElement(`(${weatherGroup}).querySelector('summary')`);
        await fill(elementSearch, 'DAYLIGHT gr');
        await waitFor(`${visibleRows}.length === 1`);
        assert.deepEqual(await evaluate(`${visibleRows}.map(button => button.getAttribute('aria-label'))`), ['Add daylight graph']);
        await fill(elementSearch, 'stairs icon');
        await waitFor(`${visibleRows}.some(button => button.getAttribute('aria-label') === 'Add stairs icon')`);
        assert.deepEqual(await evaluate(`${visibleRows}.map(button => button.getAttribute('aria-label'))`), ['Add stairs icon']);
        await fill(elementSearch, 'no-such-element');
        await waitFor(`document.querySelector('${library} [role="status"]').textContent === 'No matching elements'`);
        await click(library + ' ' + label('Clear element search'));
        await waitFor(`${librarySections}.length > 1 && !(${weatherGroup}).open`);
        assert.equal(await evaluate(query(elementSearch) + ' === document.activeElement'), true);
        await fill(elementSearch, 'daylight');
        await click(library + ' ' + label('Add daylight graph'));
        await waitFor(`[...document.querySelectorAll('${library} [role="status"]')].some(item => item.textContent === 'Daylight graph added')`);
        assert.ok((await backup()).scene.elements.some(element => element.source === 'solarTimeline'));
        await click(label('Undo'));
        assert.ok(!(await backup()).scene.elements.some(element => element.source === 'solarTimeline'));
        await chooseView('document', 'all');
        console.log('Verified Document element search, independent icon and graph results, clearing and adding from a result.');

        const labelTemplate = face.elements.find(element => element.source === 'label')!;
        const spacingFixture = { scene: { ...face, name: 'Spacing', elements: [100, 135, 200].map((x, index) => ({
            ...labelTemplate, id: `spacing-${index}`, text: 'A', x, y: 180, width: 20, height: 40, boxSizing: 'fixed' as const,
        })) }, grid: defaultGrid };
        const movementIds = spacingFixture.scene.elements.map(element => element.id);
        const movementLayer = (index: number) => `[data-layer-id="${movementIds[index]}"] .element-choice`;
        const movementArea = (index: number) => `[data-element-id="${movementIds[index]}"]`;
        const selectedLayers = "[...document.querySelectorAll('.element-choice[aria-pressed=true]')].map(button => button.closest('[data-layer-id]').dataset.layerId).sort()";
        const canvasPositions = `[${movementIds.map((_, index) => `${query(movementArea(index) + ' rect')}?.getAttribute('x')`).join(', ')}]`;
        const originalPositions = spacingFixture.scene.elements.map(element => element.x);
        const assertCanvasOffset = (offset: number) => waitFor(`JSON.stringify(${canvasPositions}) === JSON.stringify(${JSON.stringify(originalPositions.map(x => String(x + offset)))})`);
        const redoDisabled = query(label('Redo')) + ".getAttribute('aria-disabled') === 'true'";
        const withOffset = (offset: number) => ({ ...spacingFixture.scene,
            elements: spacingFixture.scene.elements.map(element => ({ ...element, x: element.x + offset })),
        });
        const mouse = (type: string, point: { x: number; y: number }, modifiers = 0) =>
            cdp.request('Input.dispatchMouseEvent', { type, ...point, modifiers, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, session);
        async function movementPoints(index: number, offset: number) {
            const area = query(movementArea(index));
            await waitFor(area);
            const points = await evaluate(`(() => {
                const rect = ${area}.querySelector('rect');
                const x = rect.x.baseVal.value + rect.width.baseVal.value / 2;
                const y = rect.y.baseVal.value + rect.height.baseVal.value / 2;
                return [0, ${offset}].map(dx => {
                    const point = new DOMPoint(x + dx, y).matrixTransform(rect.getScreenCTM());
                    return { x: point.x, y: point.y };
                });
            })()`) as { x: number; y: number }[];
            assert.equal(await evaluate(`document.elementFromPoint(${points[0].x}, ${points[0].y})?.closest('[data-element-id]')?.dataset.elementId`), movementIds[index]);
            return points;
        }

        const pair = { id: 'pair', name: 'Pair', elementIds: movementIds.slice(0, 2) };
        for (const selection of ['loose', 'grouped', 'locked']) {
            const layout = selection === 'loose' ? undefined : {
                groups: [pair],
                lockedIds: selection === 'locked' ? [movementIds[2]] : [],
            };
            const fixture = { ...spacingFixture, layout };
            await importFile('Movement.deets.json', Buffer.from(serialiseDesign(fixture)));
            await assertCanvasOffset(0);
            await click(movementLayer(0));
            for (const index of [1, 2]) {
                const [point] = await movementPoints(index, 0);
                await mouse('mousePressed', point, 8);
                await mouse('mouseReleased', point, 8);
            }
            assert.deepEqual(await evaluate(selectedLayers), movementIds);

            const [start, end] = await movementPoints(0, 10);
            const offset = selection === 'locked' ? 0 : 10;
            await mouse('mousePressed', start);
            assert.deepEqual(await evaluate(selectedLayers), movementIds);
            await mouse('mouseMoved', end);
            await assertCanvasOffset(offset);
            await mouse('mouseReleased', end);
            assert.deepEqual((await backup()).scene, withOffset(offset));
            if (offset) await click(label('Undo'));
            assert.deepEqual(await backup(), parseDesign(serialiseDesign(fixture)));
            assert.equal(await evaluate(redoDisabled), !offset);

            await assertCanvasOffset(0);
            const [point] = await movementPoints(0, 0);
            await mouse('mousePressed', point);
            await mouse('mouseReleased', point);
            assert.equal(await evaluate('document.activeElement?.dataset.elementId'), movementIds[0]);
            await cdp.request('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', modifiers: 8 }, session);
            await cdp.request('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', modifiers: 8 }, session);
            assert.deepEqual(await evaluate(selectedLayers), movementIds);
            assert.deepEqual((await backup()).scene, withOffset(offset));
            if (offset) await click(label('Undo'));
            assert.deepEqual(await backup(), parseDesign(serialiseDesign(fixture)));
            assert.equal(await evaluate(redoDisabled), !offset);
        }
        await click(movementLayer(0));
        assert.deepEqual(await evaluate(selectedLayers), [movementIds[0]]);
        const singleX = '.element-box-fields label:first-child input';
        await waitFor(query(singleX));
        await evaluate(query(singleX) + '.focus()');
        await fill(singleX, '123');
        await cdp.request('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' }, session);
        assert.equal(await evaluate(query(singleX) + '.value'), String(originalPositions[0]));
        assert.deepEqual(await evaluate(selectedLayers), [movementIds[0]]);
        assert.equal(await evaluate(redoDisabled), true);
        assert.deepEqual((await backup()).scene, spacingFixture.scene);
        await click(label('Undo'));
        assert.deepEqual(await backup(), parseDesign(serialiseDesign({ ...spacingFixture, layout: { groups: [pair], lockedIds: [] } })));
        console.log('Verified loose and grouped canvas selections, locked moves, single-step Undo and geometry Escape cancellation.');

        await importFile('Spacing.deets.json', Buffer.from(serialiseDesign(spacingFixture)));
        await click('[data-layer-id="spacing-0"] .element-choice');
        await click('.elements-panel input[type=checkbox]');
        await click('[data-layer-id="spacing-1"] .element-choice');
        await click('[data-layer-id="spacing-2"] .element-choice');
        await click('.elements-panel input[type=checkbox]');
        const spacingBounds = query('#inspector-selection .document-group-meta') + '?.textContent';
        const spacingStatus = query('.arrange-panel [role=status]') + '?.textContent';
        const positions = async () => (await backup()).scene.elements.map(element => element.x);
        const applySpacing = async (mode: string) => {
            const button = label(mode);
            await waitFor(query(button) + "?.getAttribute('aria-disabled')==='false'");
            await click(button);
            await waitFor(spacingStatus);
        };
        assert.equal(await evaluate(spacingBounds), '120 × 40 px');
        await applySpacing('Space evenly');
        assert.deepEqual(await positions(), [115, 150, 185]);
        await applySpacing('Space evenly');
        assert.deepEqual(await positions(), [115, 150, 185], 'Repeated spacing must keep the original target');
        assert.equal(await evaluate(spacingStatus), 'Already in this arrangement.');
        await commitValue('.arrange-panel input[aria-label="Spacing gap value (px)"]', '4');
        assert.equal(await evaluate(spacingBounds), '120 × 40 px');
        await applySpacing('Space between');
        assert.deepEqual(await positions(), [100, 150, 200]);
        await click(label('Undo'));
        assert.deepEqual(await positions(), [115, 150, 185]);
        assert.equal(await evaluate(spacingBounds), '90 × 40 px');
        await click(label('Undo'));
        assert.deepEqual(await positions(), [100, 135, 200], 'Repeated spacing must add no undo entry');
        await commitValue('.arrange-panel input[aria-label="Spacing gap value (px)"]', '0');
        await applySpacing('Space evenly');
        await textButton('Each layer');
        await commitValue('.batch-box-panel input[aria-label="Each layer Width value (px)"]', '24');
        await waitFor(`${spacingBounds} === '94 × 40 px'`);
        await click('.elements-panel input[type=checkbox]');
        await click('[data-layer-id="spacing-2"] .element-choice');
        await click('.elements-panel input[type=checkbox]');
        await waitFor(`${spacingBounds} === '59 × 40 px'`);
        console.log('Verified stable spacing, no-op Undo behaviour and fresh targets after resizing and changing selection.');

        const independentIcon = { ...face.elements.find(element => element.source === 'stepsIcon')! };
        delete independentIcon.activityId;
        let inspectorScene = { ...spacingFixture.scene, name: 'Inspector', elements: [
            ...spacingFixture.scene.elements.slice(0, 2).map((element, index) => ({
                ...element, text: index ? 'B' : 'A', colour: index ? 0x0000ff : 0xff0000,
                nightColour: index ? 0xffffff : 0x000000,
                align: index ? 'left' as const : 'right' as const,
                verticalAlign: index ? 'top' as const : 'bottom' as const,
            })),
            independentIcon,
        ] };
        for (const [index, elementId] of pair.elementIds.entries()) {
            inspectorScene = (await callBridge<WatchMapping>('typography', {
                scene: inspectorScene, elementId,
                typography: { ...labelTemplate.typography, size: 24 + index * 4, letterSpacing: index + 1 },
            })).scene;
        }
        await importFile('Inspector.deets.json', Buffer.from(serialiseDesign({ scene: inspectorScene, grid: defaultGrid })));
        await click(movementLayer(0));
        await click('.elements-panel input[type=checkbox]');
        await click(movementLayer(1));
        await click('.elements-panel input[type=checkbox]');
        assert.deepEqual(await evaluate(selectedLayers), pair.elementIds);
        const textValue = '#custom-text-value';
        const typeSize = '#inspector-selection input[aria-label="Size value (px)"]';
        const dayHex = '#inspector-selection input[aria-label^="Day colour picker"] + input';
        assert.equal(await evaluate(query(textValue) + '.placeholder'), 'Mixed');
        assert.equal(await evaluate(query(typeSize) + '.placeholder'), 'Mixed');
        assert.equal(await evaluate(query(dayHex) + '.placeholder'), 'Mixed');
        assert.ok(await evaluate(query('.arrange-panel [role=group][aria-label=Align]') + ' !== null'));

        const inspectorBaseline = await backup();
        const alignmentSummary = `[...document.querySelectorAll('#inspector-selection summary')].find(item => item.textContent.trim() === 'Alignment')`;
        await evaluate(`if (!(${alignmentSummary}).parentElement.open) (${alignmentSummary}).click()`);
        const alignment = query('#inspector-selection .text-alignment-controls');
        await waitFor(alignment);
        assert.equal(await evaluate(`${alignment}.querySelectorAll('button[aria-pressed="true"]').length`), 0);
        await clickElement(byText('Centre', alignment));
        await clickElement(byText('Middle', alignment));
        await waitFor(`(${byText('Centre', alignment)}).getAttribute('aria-pressed') === 'true' &&
            (${byText('Middle', alignment)}).getAttribute('aria-pressed') === 'true'`);
        assert.deepEqual((await backup()).scene.elements, inspectorBaseline.scene.elements.map((element, index) =>
            index < 2 ? { ...element, align: 'centre', verticalAlign: 'middle' } : element));
        await click(label('Undo'));
        assert.deepEqual((await backup()).scene.elements, inspectorBaseline.scene.elements.map((element, index) =>
            index < 2 ? { ...element, align: 'centre' } : element));
        await click(label('Undo'));
        assert.deepEqual(await backup(), inspectorBaseline);
        console.log('Verified mixed text alignment and atomic horizontal and vertical changes for selected layers.');
        await fill(textValue, 'Shared');
        await textButton('Apply text');
        await waitFor(query(textValue) + ".value === 'Shared' && !" + query(textValue) + '.placeholder');
        assert.deepEqual((await backup()).scene.elements.map(element => element.text), ['Shared', 'Shared', independentIcon.text]);
        await click(label('Undo'));
        assert.deepEqual(await backup(), inspectorBaseline);

        await commitValue(typeSize, '32');
        const fontSource = '#inspector-selection select[data-tooltip^="Inherit the shared watch font"]';
        await waitFor(query(typeSize) + ".value === '32' && !" + query(fontSource) + '.disabled');
        const resized = (await backup()).scene.elements;
        for (const [index, original] of inspectorBaseline.scene.elements.slice(0, 2).entries())
            assert.deepEqual(resized[index].typography, { ...original.typography, size: 32 });
        assert.deepEqual(resized[2], inspectorBaseline.scene.elements[2]);
        await click(label('Undo'));
        assert.deepEqual(await backup(), inspectorBaseline);

        await fill(dayHex, '#00ff00');
        await waitFor(`${query(dayHex)}.value === '#00ff00' && !${query(dayHex)}.placeholder &&
            ![...document.querySelectorAll('#inspector-selection [role=status]')].some(element => element.textContent.includes('Updating colours…'))`);
        assert.deepEqual((await backup()).scene.elements, inspectorBaseline.scene.elements.map((element, index) =>
            index < 2 ? { ...element, colour: 0x00ff00 } : element));
        await click(label('Undo'));
        assert.deepEqual(await backup(), inspectorBaseline);

        const presetForm = '#inspector-selection form[aria-label="New colour preset"]';
        const newPresetButton = byText('New colour preset', query('#inspector-selection'));
        async function createColourPreset(name: string, day: string, night: string) {
            await clickElement(newPresetButton);
            await fill(presetForm + ' input[name="preset-name"]', name);
            await fill(presetForm + ' input[aria-label="Preset day colour picker"] + input', day);
            await fill(presetForm + ' input[aria-label="Preset night colour picker"] + input', night);
            await click(presetForm + ' button[type="submit"]');
            await waitFor('!' + query(presetForm));
        }
        await createColourPreset('Trail accent', '#00ff00', '#ff0000');
        const withPreset = await backup();
        const preset = withPreset.scene.colourPresets?.find(item => item.name === 'Trail accent');
        assert.ok(preset);
        assert.deepEqual([preset.colour, preset.nightColour], [0x00ff00, 0xff0000]);
        assert.deepEqual(withPreset.scene.elements, inspectorBaseline.scene.elements);
        const pairedPreset = '#inspector-selection select:has(option[value="__custom__"])';
        await chooseOption(pairedPreset, 'Trail accent');
        await waitFor(`${query(pairedPreset)}.value === ${JSON.stringify(preset.id)} && !${query(pairedPreset)}.disabled`);
        assert.deepEqual((await backup()).scene.elements, inspectorBaseline.scene.elements.map((element, index) => index < 2
            ? { ...element, colour: preset.colour, nightColour: preset.nightColour, colourPresetId: preset.id, nightColourPresetId: preset.id }
            : element));
        await click(label('Undo'));
        assert.deepEqual(await backup(), withPreset);
        await click(label('Undo'));
        assert.deepEqual(await backup(), inspectorBaseline);
        console.log('Verified creating and applying a colour preset from the multi-selection inspector.');

        const fontSummary = `[...document.querySelectorAll('#inspector-selection summary')].find(item => item.textContent.trim() === 'Font')`;
        await evaluate(`if (!(${fontSummary}).parentElement.open) (${fontSummary}).click()`);
        const textPresetForm = '#inspector-selection form[aria-label="New text preset"]';
        await clickElement(byText('New text preset', query('#inspector-selection')));
        await fill(textPresetForm + ' input[name="preset-name"]', 'Trail text');
        await commitValue(textPresetForm + ' input[aria-label="Preset Size value (px)"]', '84 / 2');
        await click(textPresetForm + ' button[type="submit"]');
        await waitFor('!' + query(textPresetForm));
        const withTextPreset = await backup();
        const textPreset = withTextPreset.scene.textPresets?.find(item => item.name === 'Trail text');
        assert.ok(textPreset);
        assert.equal(textPreset.size, 42);
        assert.deepEqual(withTextPreset.scene.elements, inspectorBaseline.scene.elements);
        const textPresetSelect = '#inspector-selection select[data-tooltip^="Typography follows the selected preset"]';
        await chooseOption(textPresetSelect, 'Trail text');
        await waitFor(`${query(textPresetSelect)}?.value === ${JSON.stringify(textPreset.id)} && !${query(textPresetSelect)}.disabled`);
        const linkedTypography = (await backup()).scene.elements;
        assert.deepEqual(linkedTypography.slice(0, 2).map(item => [item.textPresetId, item.typography?.size]), [[textPreset.id, 42], [textPreset.id, 42]]);
        assert.deepEqual(linkedTypography[2], inspectorBaseline.scene.elements[2]);
        await click(label('Undo'));
        assert.deepEqual(await backup(), withTextPreset);
        await click(label('Undo'));
        assert.deepEqual(await backup(), inspectorBaseline);
        console.log('Verified creating, applying and undoing a text preset from the multi-selection inspector.');

        await click(label('Bring selected elements to the front'));
        const bringToFront = query(label('Bring selected elements to the front'));
        await waitFor(`${bringToFront}.disabled && ${bringToFront}.closest('details').getAttribute('aria-busy') === 'false'`);
        assert.deepEqual((await backup()).scene.elements.map(element => element.id), [independentIcon.id, ...pair.elementIds]);
        await click(label('Undo'));
        assert.deepEqual(await backup(), inspectorBaseline);
        await click(label('Duplicate selected elements'));
        const duplicates = pair.elementIds.map(id => id + '-copy');
        await waitFor(`JSON.stringify(${selectedLayers}) === JSON.stringify(${JSON.stringify(duplicates)})`);
        assert.deepEqual((await backup()).scene.elements.map(element => element.id),
            [...inspectorBaseline.scene.elements.map(element => element.id), ...duplicates]);
        await click(label('Delete selected elements'));
        await waitFor(`!${query('[data-layer-id="' + duplicates[0] + '"]')}`);
        assert.deepEqual(await backup(), inspectorBaseline);
        await click(label('Undo'));
        assert.deepEqual((await backup()).scene.elements.map(element => element.id).slice(-2), duplicates);
        await click(label('Undo'));
        assert.deepEqual(await backup(), inspectorBaseline);
        await click(movementLayer(0));
        await click('.elements-panel input[type=checkbox]');
        await click(movementLayer(1));
        await click(`[data-layer-id="${independentIcon.id}"] .element-choice`);
        await click('.elements-panel input[type=checkbox]');
        assert.equal(await evaluate(query(textValue) + ' === null'), true);
        assert.equal(await evaluate(query(typeSize) + ' === null'), true);
        assert.equal(await evaluate(query(dayHex) + ' !== null'), true);
        async function pressDelete(selector: string, key = 'Delete', repeat = false) {
            return evaluate(query(selector) + ".dispatchEvent(new KeyboardEvent('keydown', " +
                JSON.stringify({ key, repeat, bubbles: true, cancelable: true }) + "))");
        }
        await click(movementLayer(0));
        await click('.elements-panel input[type=checkbox]');
        await click(movementLayer(1));
        await click('.elements-panel input[type=checkbox]');
        await click(label('Duplicate selected elements'));
        await waitFor(`JSON.stringify(${selectedLayers}) === JSON.stringify(${JSON.stringify(duplicates)})`);
        assert.equal(await pressDelete(typeSize, 'Backspace'), true, 'Value fields keep their normal editing keys');
        assert.equal(await pressDelete('.element-choice[aria-pressed="true"]', 'Backspace', true), false);
        assert.deepEqual((await backup()).scene.elements.map(element => element.id).slice(-2), duplicates);
        assert.equal(await pressDelete('.element-choice[aria-pressed="true"]', 'Backspace'), false);
        await waitFor(`!${query('[data-layer-id="' + duplicates[0] + '"]')}`);
        assert.deepEqual(await backup(), inspectorBaseline);
        await click(label('Undo'));
        assert.deepEqual((await backup()).scene.elements.map(element => element.id).slice(-2), duplicates);
        await click(label('Undo'));
        assert.deepEqual(await backup(), inspectorBaseline);
        console.log('Verified multi-selection inspector controls, mixed values, atomic edits and compatible control availability.');

        let formatScene = { ...face, name: 'Format selection' };
        for (const source of ['hours', 'minutes', 'weekday', 'day', 'seconds', 'secondsRing']) {
            formatScene = await native('add', { scene: formatScene, source });
        }
        await importFile('Formats.deets.json', Buffer.from(serialiseDesign({ scene: formatScene, grid: defaultGrid })));
        const formatLayer = (source: string) =>
            `[data-layer-id="${formatScene.elements.find(element => element.source === source)!.id}"] .element-choice`;
        const formatGroup = (name: string) => query(`#inspector-selection [role="group"][aria-label="${name}"]`);
        async function selectTwoFormats(first: string, second: string) {
            await click(formatLayer(first));
            await click('.elements-panel input[type=checkbox]');
            await click(formatLayer(second));
            await click('.elements-panel input[type=checkbox]');
        }
        async function checkDisabledFormats(name: string, active: string[]) {
            const group = formatGroup(name);
            await waitFor(group);
            assert.equal(await evaluate(`${group}.querySelectorAll('button:not(:disabled)').length`), 0);
            assert.deepEqual(await evaluate(`[...${group}.querySelectorAll('button[aria-pressed="true"]')].map(button => button.textContent.trim())`), active);
        }
        await selectTwoFormats('hours', 'minutes');
        await checkDisabledFormats('Time display', ['HH', 'MM']);
        await click(formatLayer('hours'));
        assert.equal(await evaluate(`${formatGroup('Time display')}.querySelector('button[aria-label="Minutes only"]').disabled`), false);
        await createColourPreset('Single layer preset', '#ff0000', '#00ff00');
        const hourStyle = (await backup()).scene.colourPresets?.find(item => item.name === 'Single layer preset');
        assert.ok(hourStyle);
        const backgroundPair = '.text-background-controls > label select';
        const hourLayer = (document: Awaited<ReturnType<typeof backup>>) =>
            document.scene.elements.find((element) => element.source === 'hours');
        await chooseOption(backgroundPair, 'Single layer preset');
        const styledHours = hourLayer(await backup());
        assert.equal(styledHours?.backgroundColourPresetId, hourStyle.id);
        assert.equal(styledHours?.nightBackgroundColourPresetId, hourStyle.id);
        assert.equal(styledHours?.backgroundColour, 0xff0000);
        assert.equal(styledHours?.nightBackgroundColour, 0x00ff00);
        await chooseOption('.text-background-channel:first-of-type select', 'Custom');
        const customDay = hourLayer(await backup());
        assert.equal(customDay?.backgroundColourPresetId, undefined);
        assert.equal(customDay?.backgroundColour, 0xff0000);
        assert.equal(customDay?.nightBackgroundColourPresetId, hourStyle.id);
        await click(label('Undo'));
        assert.deepEqual(hourLayer(await backup()), styledHours);
        await selectTwoFormats('weekday', 'day');
        await checkDisabledFormats('Date display', ['Weekday', 'DD']);
        await selectTwoFormats('seconds', 'secondsRing');
        await checkDisabledFormats('Time display', ['SS']);
        await checkDisabledFormats('Seconds display', ['Digits', 'Outer ring']);
        console.log('Verified single-selection format controls and highlighted read-only time and date variants in multi-selection.');

        await chooseView('document', 'styles');
        const styles = query('#sidebar-styles');
        for (const groupTitle of ['Text presets', 'Colour presets']) {
            const summary = `[...${styles}.querySelectorAll('summary')].find(item => item.textContent.trim() === ${JSON.stringify(groupTitle)})`;
            await evaluate(`if (!(${summary}).parentElement.open) (${summary}).click()`);
        }
        const textList = '#sidebar-styles .preset-list[aria-label="Text presets"]';
        const colourList = '#sidebar-styles .preset-list[aria-label="Colour presets"]';
        await clickElement(byText('New text preset', styles));
        const textRow = textList + ' button.preset-row[aria-expanded="true"]';
        const textName = textList + ' .preset-editor:not([hidden]) input[type="text"]';
        await waitFor(query(textRow));
        await fill(textName, 'Document text');
        await waitFor(`!${query('#sidebar-styles .preset-library [role="status"]')}`);
        assert.ok((await backup()).scene.textPresets?.some(item => item.name === 'Document text'));
        await click(textRow);
        await waitFor(`!${query(textList + ' .preset-editor:not([hidden])')}`);
        await click(textList + ' button[aria-label="Document text"]');
        await waitFor(query(textRow));
        const exportButton = query(label('Export Garmin'));
        const sendButton = byText('Send to watch');
        async function renameAndClick(name: string, button: string) {
            await waitFor(`(${button}) && !(${button}).disabled`);
            // Dispatch both actions in one browser task so the debounce cannot run first.
            await evaluate(`(async () => {
                ${setInput(textName, name)}
                await Promise.resolve();
                (${button}).click();
            })()`);
        }
        const presetError = query('.file-action-notices .file-action-notice [role=alert]');
        for (const button of [exportButton, sendButton]) {
            await renameAndClick('', button);
            await waitFor(`${presetError}?.textContent.includes('Give each text preset a unique name')`);
            assert.equal(await evaluate(query('.wireless-dialog[open]') + ' === null'), true);
            await waitFor(`${query(textName)}.value === 'Document text'`);
            await clickElement(`${presetError}.closest('.file-action-notice').querySelector('button')`);
        }
        console.log('Verified Export and Send report preset validation errors before proceeding.');

        let renamedPreset = 'Document text';
        if (signed) {
            renamedPreset = 'Last visible text preset edit';
            const programme = await download('.prg', () => renameAndClick(renamedPreset, exportButton));
            await importFile(programme.name, programme.bytes);
            assert.ok((await backup()).scene.textPresets?.some(item => item.name === renamedPreset));
            await click(textList + ' button[aria-label="' + renamedPreset + '"]');
            await waitFor(query(textRow));
            console.log('Verified immediately exporting a renamed preset and restoring its new name from the compiled file.');
        }
        await clickElement(byText('Delete text preset', query(textList)));
        await waitFor(`!${query('#sidebar-styles .preset-library [role="status"]')}`);
        assert.ok(!(await backup()).scene.textPresets?.some(item => item.name === renamedPreset));

        const savedColourRow = colourList + ' button[aria-label="Single layer preset"]';
        await waitFor(query(savedColourRow));
        assert.equal(await evaluate(query(savedColourRow) + ".querySelectorAll('.preset-swatch').length"), 2);
        await clickElement(byText('New colour preset', styles));
        const colourRow = colourList + ' button.preset-row[aria-expanded="true"]';
        await waitFor(query(colourRow));
        await fill(colourList + ' .preset-editor:not([hidden]) input[type="text"]', 'Document colour');
        await waitFor(`!${query('#sidebar-styles .preset-library [role="status"]')}`);
        assert.deepEqual((await backup()).scene.colourPresets?.map(item => item.name), ['Single layer preset', 'Document colour']);
        await click(savedColourRow);
        assert.equal(await evaluate(query(colourRow) + ".getAttribute('aria-label')"), 'Single layer preset');
        assert.equal(await evaluate(query(colourList) + ".querySelectorAll('.preset-editor:not([hidden])').length"), 1);
        await click(savedColourRow);
        await waitFor(`!${query(colourList + ' .preset-editor:not([hidden])')}`);
        await chooseView('document', 'all');
        console.log('Verified browsing, expanding, renaming and deleting presets in the Document lists.');

        await chooseView('document', 'watch-settings');
        const watchSettings = '#sidebar-watch-settings';
        const layerPicker = watchSettings + ' select[aria-label="Configure layer"]';
        const layerList = watchSettings + ' .preset-list[aria-label="On-watch layer options"]';
        const layerName = (source: string) => elementName(formatScene, formatScene.elements.find(element => element.source === source)!.id);
        const watchLayerRow = (source: string) => layerList + ' > li > button[aria-label=' + JSON.stringify(layerName(source)) + ']';
        async function openWatchLayer(source: string) {
            const row = query(watchLayerRow(source));
            if (await evaluate(row + ' !== null')) {
                if (await evaluate(row + '.getAttribute("aria-expanded")') !== 'true') await click(watchLayerRow(source));
            } else {
                await chooseOption(layerPicker, layerName(source));
            }
        }
        const addReplacement = watchSettings + ' details.watch-swap-add';
        async function openReplacementForm() {
            await waitFor(query(addReplacement));
            if (!await evaluate(query(addReplacement) + '.open')) await click(addReplacement + ' > summary');
        }
        const previewReplacement = watchSettings + ' .watch-option-swaps > label > select';
        await openWatchLayer('seconds');
        await waitFor(query(watchLayerRow('seconds')) + ' === document.activeElement');
        const secondsOption = watchSettings + ' .watch-option-seconds input';
        assert.equal(await evaluate(query(secondsOption) + '.checked'), false);
        assert.equal(await evaluate(query('#inspector-selection .watch-options') + ' === null'), true);
        const withoutWatchSettings = await backup();
        assert.ok(withoutWatchSettings.scene.elements.every(element => !element.watchOptions));
        assert.ok(withoutWatchSettings.scene.colourPresets?.every(preset => !preset.watchColours));
        assert.equal(withoutWatchSettings.scene.watchBackgrounds, undefined);
        await click(secondsOption);
        assert.equal((await backup()).scene.elements.find(element => element.source === 'seconds')?.watchOptions?.seconds, true);
        await click(label('Undo'));
        assert.deepEqual(await backup(), withoutWatchSettings);
        await click(label('Redo'));
        await openWatchLayer('stepsIcon');
        await chooseOption(watchSettings + ' .watch-option-data select', 'Heart rate');
        await openWatchLayer('steps');
        const dataRows = watchSettings + ' .watch-option-data .preset-list';
        await click(dataRows + ' ' + label('Heart rate'));
        await waitFor(query(dataRows + ' ' + label('Remove Heart rate choice')));
        const linkedData = await backup();
        assert.deepEqual(linkedData.scene.elements.find(element => element.source === 'steps')?.watchOptions, { data: ['heartRate'] });
        assert.equal(linkedData.scene.elements.find(element => element.source === 'stepsIcon')?.watchOptions, undefined);
        const canvasElement = (elementId: string) => query(`.watch-areas [data-element-id="${elementId}"]`);
        const sourceLabel = (source: string, label: string) =>
            canvasElement(id(source)) + '?.getAttribute("aria-label")?.startsWith(' + JSON.stringify(label + ' ·') + ')';
        const dataPreview = watchSettings + ' select[aria-label="Preview data"]';
        await chooseOption(dataPreview, 'Heart rate');
        await waitFor(sourceLabel('steps', 'Heart rate') + ' && ' + sourceLabel('stepsIcon', 'Heart icon'));
        assert.deepEqual(await backup(), linkedData);
        await openWatchLayer('stepsWeek');
        await waitFor(sourceLabel('steps', 'Daily steps') + ' && ' + sourceLabel('stepsIcon', 'Steps icon'));
        const graphChoices = watchSettings + ' .watch-option-graph select';
        const beforeGraphChoice = await backup();
        const originalGraph = beforeGraphChoice.scene.elements.find(element => element.source === 'stepsWeek');
        assert.ok(originalGraph);
        await waitFor(query(graphChoices));
        assert.equal(await evaluate(`${query(graphChoices)}.querySelector('option[value="stepsWeek"]') === null`), true);
        await chooseOption(graphChoices, 'Flights graph');
        const withGraphChoice = await backup();
        assert.deepEqual(withGraphChoice.scene.elements.find(element => element.source === 'stepsWeek'), {
            ...originalGraph, watchOptions: { graphs: ['floorsWeek'] },
        });
        await click(label('Undo'));
        assert.deepEqual(await backup(), beforeGraphChoice);
        await click(label('Redo'));
        assert.deepEqual(await backup(), withGraphChoice);
        await openWatchLayer('stepsWeek');
        const graphPreview = watchSettings + ' select[aria-label="Preview graph"]';
        await chooseOption(graphPreview, 'Flights graph');
        await waitFor(sourceLabel('stepsWeek', 'Weekly floors'));
        assert.deepEqual(await backup(), withGraphChoice);
        await chooseOption(graphPreview, 'Original');
        await waitFor(sourceLabel('stepsWeek', 'Weekly steps'));
        const graphRows = watchSettings + ' .watch-option-graph .preset-list';
        await click(graphRows + ' ' + label('Flights graph'));
        await waitFor(query(graphRows + ' ' + label('Remove Flights graph choice')));
        await click(watchLayerRow('stepsWeek'));
        await waitFor(query(watchLayerRow('stepsWeek')) + '.getAttribute("aria-expanded") === "false"');

        assert.equal(await evaluate(`Array.from(${query(watchSettings)}.querySelectorAll('summary')).some(item => item.textContent === 'Element swap')`), true);
        await openWatchLayer('label');
        const replacementPicker = watchSettings + ' .watch-swap-existing';
        assert.equal(await evaluate(query(addReplacement) + '.open'), false);
        await openReplacementForm();
        await chooseOption(replacementPicker, layerName('time'));
        await waitFor('!' + query(addReplacement) + '.open');
        await waitFor(`${canvasElement(id('time'))} && ${canvasElement(id('label'))}`);
        await click(watchSettings + ' .watch-option-hide input');
        const withElementSwap = await backup();
        assert.deepEqual(withElementSwap.scene.elements.find(element => element.source === 'label')?.watchOptions, {
            hide: true, swaps: [id('time')],
        });
        await openWatchLayer('time');
        assert.equal(await evaluate(query(replacementPicker) + ' === null'), true);
        await click(label('Undo'));
        assert.deepEqual((await backup()).scene.elements.find(element => element.source === 'label')?.watchOptions, { swaps: [id('time')] });
        await click(label('Redo'));
        assert.deepEqual(await backup(), withElementSwap);

        await openWatchLayer('label');
        const libraryReplacement = watchSettings + ' .watch-swap-library';
        assert.ok(withElementSwap.scene.elements.every(element => element.source !== 'battery'));
        await openReplacementForm();
        await chooseOption(libraryReplacement, 'Battery');
        const replacementRows = watchSettings + ' .preset-list[aria-label="Replacement elements"]';
        await waitFor(query(replacementRows + ' ' + label('Battery 1')));
        await waitFor('!' + query(addReplacement) + '.open');
        const withLibraryReplacement = await backup();
        const battery = withLibraryReplacement.scene.elements.find(element => element.source === 'battery');
        assert.ok(battery);
        assert.deepEqual(withLibraryReplacement.scene.elements.find(element => element.source === 'label')?.watchOptions?.swaps, [id('time'), battery.id]);
        await click(label('Undo'));
        assert.deepEqual(await backup(), withElementSwap);
        await click(label('Redo'));
        assert.deepEqual(await backup(), withLibraryReplacement);

        await openWatchLayer('label');
        await openReplacementForm();
        const replacementIconInput = query(watchSettings + ' input[aria-label="Choose replacement icon file"]');
        await evaluate(`(() => {
            const input = ${replacementIconInput};
            const transfer = new DataTransfer();
            const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><rect width="2" height="2"/></svg>';
            transfer.items.add(new File([svg], 'Trail icon.svg', { type: 'image/svg+xml' }));
            input.files = transfer.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await waitFor(query(replacementRows + ' ' + label('Trail icon')));
        await waitFor('!' + query(addReplacement) + '.open');
        const withImportedReplacement = await backup();
        const importedIcon = withImportedReplacement.scene.elements.find(element => element.source === 'customIcon');
        assert.ok(importedIcon);
        assert.deepEqual(importedIcon.icon, { name: 'Trail icon', width: 2, height: 2, bits: 'f0' });
        assert.deepEqual(withImportedReplacement.scene.elements.find(element => element.source === 'label')?.watchOptions, {
            hide: true, swaps: [id('time'), battery.id, importedIcon.id], hiddenSwaps: [battery.id, importedIcon.id],
        });

        const labelArea = canvasElement(id('label'));
        const timeArea = canvasElement(id('time'));
        const batteryArea = canvasElement(battery.id);
        const importedArea = canvasElement(importedIcon.id);
        await waitFor(`${labelArea} && ${timeArea} && !${batteryArea} && !${importedArea}`);
        await chooseOption(previewReplacement, layerName('time'));
        await waitFor(`!${labelArea} && ${timeArea} && !${batteryArea} && !${importedArea}`);
        await chooseOption(previewReplacement, 'Battery 1');
        await waitFor(`!${labelArea} && !${timeArea} && ${batteryArea} && !${importedArea}`);
        assert.deepEqual(await backup(), withImportedReplacement);
        await click(watchLayerRow('label'));
        await waitFor(query(watchLayerRow('label')) + '.getAttribute("aria-expanded") === "false"');
        await waitFor(`${labelArea} && ${timeArea} && !${batteryArea} && !${importedArea}`);
        await openWatchLayer('label');
        await chooseOption(previewReplacement, 'Battery 1');
        await waitFor(`!${labelArea} && !${timeArea} && ${batteryArea} && !${importedArea}`);
        await chooseOption(previewReplacement, 'Original');
        await waitFor(`${labelArea} && ${timeArea} && !${batteryArea} && !${importedArea}`);
        await chooseOption(previewReplacement, 'Trail icon');
        await waitFor(`!${labelArea} && !${timeArea} && !${batteryArea} && ${importedArea}`);
        await click(replacementRows + ' ' + label('Trail icon'));
        await click(replacementRows + ' ' + label('Remove Trail icon replacement'));
        const afterRemove = await backup();
        assert.deepEqual(afterRemove.scene.elements.find(element => element.source === 'label')?.watchOptions, {
            hide: true, swaps: [id('time'), battery.id], hiddenSwaps: [battery.id],
        });
        await click(label('Undo'));
        assert.deepEqual(await backup(), withImportedReplacement);
        await waitFor(`${labelArea} && ${timeArea} && !${batteryArea} && !${importedArea}`);

        const watchStyles = watchSettings + ' .preset-list[aria-label="On-watch colour styles"]';
        const styleChoices = watchStyles + ' .watch-option-colours';
        const backgroundChoices = watchSettings + ' details:nth-of-type(2) .watch-option-colours';
        const alternativeName = ' .font-choice input';
        async function addAlternative(choices: string, day: string, night: string) {
            await clickElement(byText('Add colour alternative', query(choices)));
            await commitValue(choices + alternativeName, 'Trail');
            await fill(choices + ' input[aria-label="Day alternative colour picker"] + input', day);
            await fill(choices + ' input[aria-label="Night alternative colour picker"] + input', night);
        }
        await click(watchStyles + ' ' + label('Single layer preset'));
        await addAlternative(styleChoices, '#abcdef', '#123456');
        await click(watchStyles + ' ' + label('Document colour'));
        await addAlternative(styleChoices, '#00aabb', '#001234');
        await addAlternative(backgroundChoices, '#000055', '#000000');
        await click(label('Day'));
        const beforeRename = await backup();
        const backgroundPreview = backgroundChoices + ' select[aria-label="Preview background alternatives"]';
        const cornerPixel = 'JSON.stringify(Array.from(document.querySelector(".watch canvas").getContext("2d").getImageData(0,0,1,1).data))';
        const originalBackground = await evaluate(cornerPixel);
        await chooseOption(backgroundPreview, 'Trail');
        await waitFor(cornerPixel + " === '[0,0,82,255]'");
        await click(watchStyles + ' ' + label('Single layer preset'));
        const stylePreview = styleChoices + ' select[aria-label="Preview single layer preset alternatives"]';
        const currentFrame = await evaluate('document.querySelector(".watch canvas").toDataURL()');
        await chooseOption(stylePreview, 'Trail');
        await waitFor('document.querySelector(".watch canvas").toDataURL() !== ' + JSON.stringify(currentFrame));
        assert.equal(await evaluate(cornerPixel), '[0,0,82,255]');
        assert.deepEqual(await backup(), beforeRename);
        await chooseOption(stylePreview, 'Original');
        await chooseOption(backgroundPreview, 'Original');
        await waitFor(cornerPixel + ' === ' + JSON.stringify(originalBackground));
        await click(watchStyles + ' ' + label('Document colour'));
        await click(styleChoices + ' ' + label('Trail'));
        await commitValue(styleChoices + alternativeName, 'Open trail');
        const withWatchSettings = await backup();
        assert.deepEqual(withWatchSettings.scene.elements.find(element => element.source === 'steps')?.watchOptions, { data: ['heartRate'] });
        assert.deepEqual(withWatchSettings.scene.colourPresets?.map(({ name, watchColours }) => [name, watchColours]), [
            ['Single layer preset', [{ name: 'Trail', colour: 0xabcdef, nightColour: 0x123456 }]],
            ['Document colour', [{ name: 'Open trail', colour: 0x00aabb, nightColour: 0x001234 }]],
        ]);
        assert.deepEqual(withWatchSettings.scene.watchBackgrounds, [{ name: 'Trail', colour: 0x000055, nightColour: 0 }]);
        await click(label('Undo'));
        assert.deepEqual(await backup(), beforeRename);
        await click(label('Redo'));
        assert.deepEqual(await backup(), withWatchSettings);
        await click(watchStyles + ' ' + label('Single layer preset'));
        await click(styleChoices + ' ' + label('Trail'));
        await chooseView('document', 'styles');
        await click(savedColourRow);
        // Model the two edits landing before Styles' debounce completes.
        await evaluate(`(async () => {
            ${setInput(colourList + ' .preset-editor:not([hidden]) input[type="text"]', 'Renamed colour preset')}
            await Promise.resolve();
            ${setInput(styleChoices + ' input[aria-label="Day alternative colour picker"] + input', '#fedcba')}
        })()`);
        await waitFor(`!${query('#sidebar-styles .preset-library [role="status"]')}`);
        const renamedStyle = await backup();
        assert.deepEqual(renamedStyle.scene.colourPresets?.[0], {
            ...withWatchSettings.scene.colourPresets![0], name: 'Renamed colour preset',
            watchColours: [{ name: 'Trail', colour: 0xfedcba, nightColour: 0x123456 }],
        });
        await importFile('Watch settings.deets.json', Buffer.from(serialiseDesign(renamedStyle)));
        assert.deepEqual(await backup(), renamedStyle);
        if (signed) {
            const linkedHours = hourLayer(renamedStyle);
            assert.ok(linkedHours);
            const backgroundDesign = { scene: { ...renamedStyle.scene, elements: [linkedHours] }, grid: defaultGrid };
            await importFile('Styled text background.deets.json', Buffer.from(serialiseDesign(backgroundDesign)));
            const accepted = await backup();
            assert.equal(hourLayer(accepted)?.backgroundColourPresetId, hourStyle.id);
            const programme = await download('.prg', () => click(label('Export Garmin')));
            assert.deepEqual(await readPrgDesign(programme.bytes), accepted);
            console.log('Verified linked Day and Night text backgrounds in a signed Garmin export and its editable metadata.');
        }
        await chooseView('document', 'all');
        console.log('Verified live on-watch colour and Element swap previews, original visibility, Library and SVG choices, Undo and editable re-import.');

        await importFile('Trail.deets.json', Buffer.from(sourceFile));
        await click('.file-action-notice:has([role=status]) .file-action-dismiss');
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
        let dirty = await backup();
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
        await click(row('time'));
        assert.equal(await evaluate(query(label('Delete element')) + '.disabled'), true);
        assert.equal(await pressDelete(row('time')), false);
        assert.deepEqual(await backup(), dirty);

        const guideId = Object.keys(dirty.grid.edits ?? {}).at(-1)!;
        const guide = 'svg.grid-editor [data-grid-id="' + guideId + '"]';
        await waitFor(query(guide));
        await evaluate(query(guide) + '.focus()');
        await waitFor(query(guide) + ".getAttribute('aria-pressed') === 'true'");
        assert.equal(await pressDelete(guide), false);
        await waitFor(`!${query(guide)}`);
        const deletedGuide = await backup();
        assert.deepEqual(deletedGuide.scene, dirty.scene);
        assert.deepEqual(deletedGuide.grid.edits, { ...dirty.grid.edits, [guideId]: null });
        await click(label('Undo'));
        assert.deepEqual(await backup(), dirty);
        await waitFor(query(guide));
        await evaluate(query(guide) + '.focus()');
        await textButton('Delete line');
        await waitFor(`!${query(guide)}`);
        assert.deepEqual(await backup(), deletedGuide);
        await click(label('Undo'));
        assert.deepEqual(await backup(), dirty);
        console.log('Verified Delete and Backspace for selected layers and guides, locked layers, input guards and single-step Undo.');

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
        await chooseView('inspector', 'all');
        async function selectGridArea(x: number, y: number) {
            const target = query('svg.grid-editor .grid-area-hit');
            await waitFor(target);
            await evaluate(`(() => {
                const target = ${target};
                const point = new DOMPoint(${x}, ${y}).matrixTransform(target.getScreenCTM());
                target.dispatchEvent(new PointerEvent('pointerdown', {
                    bubbles: true, button: 0, pointerId: 1, clientX: point.x, clientY: point.y,
                }));
            })()`);
            await waitFor(query('.grid-area-panel'));
        }
        const rows = '.grid-area-subdivision label:first-of-type select';
        const columns = '.grid-area-subdivision label:nth-of-type(2) select';
        const gap = '.grid-area-panel input[aria-label="Gap value (px)"]';
        const previewCells = "[...document.querySelectorAll('.grid-area-cell')]";
        const checkCellGap = (expected: number) => waitFor(`(() => {
            const [first, second, extra] = ${previewCells};
            return first && second && !extra && Number(second.getAttribute('y')) -
                Number(first.getAttribute('y')) - Number(first.getAttribute('height')) === ${expected};
        })()`);
        await importFile('Undivided.deets.json', Buffer.from(serialiseDesign({
            scene: { ...dirty.scene, elements: [] }, grid: defaultGrid,
        })));
        const emptyGridHit = query('svg.grid-editor .grid-area-hit');
        await waitFor(emptyGridHit);
        const wholeFacePoint = await evaluate(`(() => {
            const hit = ${emptyGridHit};
            const centre = hit.cx.baseVal.value;
            const point = new DOMPoint(centre + hit.r.baseVal.value * .9, centre).matrixTransform(hit.getScreenCTM());
            return { x: point.x, y: point.y };
        })()`) as { x: number; y: number };
        await cdp.request('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...wholeFacePoint }, session);
        await cdp.request('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...wholeFacePoint }, session);
        await waitFor(query('.grid-area-selection path') + ' && ' + query('.grid-area-panel'));
        await chooseOption(rows, '2');
        await checkCellGap(0);
        assert.equal((await backup()).grid.visible, false);
        assert.deepEqual((await backup()).grid.subdivisions, { '~0': { rows: 2, columns: 1, gap: 0 } });
        await importFile('Undivided with artwork.deets.json', Buffer.from(serialiseDesign({
            scene: dirty.scene, grid: defaultGrid,
        })));
        await selectGridArea(devices[face.device] / 2, devices[face.device] / 2);
        await waitFor(query('.watch-areas .area > rect'));
        const artworkPoint = await evaluate(`(() => {
            for (const rect of document.querySelectorAll('.watch-areas .area > rect')) {
                const point = new DOMPoint(rect.x.baseVal.value + rect.width.baseVal.value / 2,
                    rect.y.baseVal.value + rect.height.baseVal.value / 2).matrixTransform(rect.getScreenCTM());
                if (document.elementFromPoint(point.x, point.y)?.closest('.watch-areas .area'))
                    return { x: point.x, y: point.y };
            }
        })()`) as { x: number; y: number };
        assert.ok(artworkPoint, 'An artwork hit target must cover the undivided grid');
        const wheelOverArtwork = (deltaX: number, deltaY: number, modifiers = 0, timestamp?: number) => cdp.request('Input.dispatchMouseEvent', {
            type: 'mouseWheel', ...artworkPoint, deltaX, deltaY, modifiers, timestamp,
        }, session);
        await wheelOverArtwork(0, 80, 8);
        await waitFor(`${query(columns)}?.value === '2'`, 1_000);
        assert.equal(await evaluate(`${query(rows)}?.value`), '1');
        // Chrome expects epoch seconds. Keep each wheel burst together across DevTools round trips.
        const artworkGestureTime = Date.now() / 1_000;
        await wheelOverArtwork(-1, 5, 0, artworkGestureTime);
        await wheelOverArtwork(-19, 4, 0, artworkGestureTime);
        await wheelOverArtwork(-20, 25, 0, artworkGestureTime);
        assert.equal(await evaluate(`${query(columns)}?.value`), '2');
        await wheelOverArtwork(-20, 4, 0, artworkGestureTime);
        await waitFor(`${query(columns)}?.value === '1'`, 1_000);
        await wheelOverArtwork(80, 0);
        await waitFor(`${query(columns)}?.value === '2'`, 1_000);
        assert.equal(await evaluate(`${query(rows)}?.value`), '1');
        assert.deepEqual((await backup()).scene, dirty.scene);
        await openTrail();
        console.log('Verified subdividing the whole watch area, including scrolling over artwork without grid dividers.');

        await selectGridArea(220, 220);
        await chooseOption(rows, '2');
        await checkCellGap(0);
        await commitValue(gap, '3 * 2');
        await checkCellGap(6);
        const subdivided = await backup();
        assert.deepEqual(subdivided.scene, dirty.scene);
        assert.notDeepEqual(subdivided.grid, dirty.grid);
        const groupPicker = '.grid-area-panel select:has(optgroup[label="Groups"])';
        await chooseOption(groupPicker, 'Clock');
        await textButton('Place group');
        await waitFor(`${query('.grid-area-panel [role=alert]')}?.textContent.includes('Unlock every group member')`);
        assert.deepEqual(await backup(), subdivided);
        await chooseOption(groupPicker, 'Activity');
        await chooseOption('.grid-area-panel select:has(option[value="keep"])', 'Use cells');
        await textButton('Place group');
        await waitFor(byText('Place again'));
        const placed = await backup();
        assert.deepEqual(placed.layout, subdivided.layout);
        assert.deepEqual(placed.grid, subdivided.grid);
        const translations = (before: typeof face, after: typeof face) => {
            assert.equal(after.elements.length, before.elements.length);
            return after.elements.map((element, index) => {
                const original = before.elements[index];
                const { x, y, ...properties } = element;
                const { x: oldX, y: oldY, ...originalProperties } = original;
                assert.deepEqual(properties, originalProperties);
                if (element.source !== 'steps' && element.source !== 'stepsIcon') assert.deepEqual(element, original);
                return [x - oldX, y - oldY];
            });
        };
        function assertPairMoved(before: typeof face, after: typeof face) {
            const offsets = translations(before, after);
            const stepOffset = offsets[before.elements.findIndex(element => element.source === 'steps')];
            assert.notDeepEqual(stepOffset, [0, 0]);
            assert.deepEqual(stepOffset, offsets[before.elements.findIndex(element => element.source === 'stepsIcon')]);
        }
        assertPairMoved(subdivided.scene, placed.scene);
        await commitValue(gap, '14');
        await checkCellGap(14);
        const narrowCells = await backup();
        assert.deepEqual(narrowCells.scene, placed.scene);
        await textButton('Place again');
        await waitFor(`${query('.grid-area-panel [role=alert]')}?.textContent.includes('Cell 1 needs')`);
        assert.deepEqual(await backup(), narrowCells);
        await commitValue(gap, '2');
        await checkCellGap(2);
        const changedGap = await backup();
        assert.deepEqual(changedGap.scene, placed.scene);
        assert.notDeepEqual(changedGap.grid, placed.grid);
        const paintedSteps = query(`[data-element-id="${id('steps')}"]`) + "?.getAttribute('aria-label')";
        const previousPaintedSteps = await evaluate(paintedSteps);
        assert.equal(typeof previousPaintedSteps, 'string');
        await textButton('Place again');
        await waitFor(`${byText('Place again')} && ${paintedSteps} && ${paintedSteps} !== ${JSON.stringify(previousPaintedSteps)}`);
        const replaced = await backup();
        assert.deepEqual(replaced.layout, placed.layout);
        assert.deepEqual(replaced.grid, changedGap.grid);
        assertPairMoved(placed.scene, replaced.scene);
        await click(label('Undo'));
        assert.deepEqual(await backup(), changedGap);
        dirty = changedGap;
        await save('Trail');
        await openTrail();
        assert.deepEqual(await backup(), dirty);
        await selectGridArea(220, 220);
        await waitFor(`${query(rows)}?.value === '2' && ${query(gap)}?.value === '2'`);
        await selectGridArea(160, 160);
        await waitFor(`${query(rows)}?.value === '1' && ${query(gap)}?.value === '0'`);
        await evaluate(query('.watch-editor') + ".dispatchEvent(new KeyboardEvent('keydown', { bubbles:true, key:'Escape' }))");
        console.log('Verified grid subdivision previews, locked group rejection, linked placement, explicit replacement and independent Undo through saved reopen.');

        await cdp.request('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false }, session);
        const size = devices[face.device], centre = size / 2, radius = centre - (face.edgeInset ?? 0);
        const seamGrid = { ...defaultGrid, visible: true, edits: {
            'rows-1': -.4, 'rows-2': .4, 'columns-1': -.4, 'columns-2': .6, 'columns-3': .4,
        } };
        await importFile('Seam.deets.json', Buffer.from(serialiseDesign({ ...dirty, grid: seamGrid })));
        await selectGridArea(centre + 1, centre);
        await chooseOption(rows, '2');
        await chooseOption(columns, '3');
        await commitValue(gap, '6');
        await waitFor(`${previewCells}.length === 6 && ${query(gap)}?.value === '6'`);
        await chooseOption(groupPicker, 'Activity');
        const repeatPlacement = async () => {
            await textButton('Place again');
            await waitFor(`${byText('Place again')} &&
                ${query('.grid-area-panel')}?.closest('details').getAttribute('aria-busy') === 'false'`);
            assert.equal(await evaluate(query('.grid-area-panel [role="alert"]') + '?.textContent'), undefined);
        };
        await textButton('Place group');
        await waitFor(byText('Place again'));
        const previewBox = query('.grid-area-selection > rect:not(.grid-area-cell)');
        const readPlacementBox = `['x', 'y', 'width', 'height'].map(key => ${previewBox}?.getAttribute(key))`;
        const readCells = `${previewCells}.map(cell => ['x', 'y', 'width', 'height'].map(key => cell.getAttribute(key)))`;
        const box = await evaluate(readPlacementBox);
        const cells = await evaluate(readCells);
        const beforeDrag = await backup();
        assertPairMoved(dirty.scene, beforeDrag.scene);
        async function dragGuide(from: number, to: number, preview: () => Promise<void>) {
            const target = query('svg.grid-editor [data-grid-id="columns-2"] .grid-line-hit');
            const path = target + "?.getAttribute('d')";
            const originalPath = await evaluate(path);
            const points = await evaluate(`[${from}, ${to}].map(x => {
                const p = new DOMPoint(x, ${centre}).matrixTransform(${target}.getScreenCTM());
                return { x: p.x, y: p.y };
            })`) as { x: number; y: number }[];
            const hit = await evaluate(`document.elementFromPoint(${points[0].x}, ${points[0].y})?.closest('[data-grid-id]')?.dataset.gridId`);
            assert.equal(hit, 'columns-2', 'The guide must receive the drag');
            await cdp.request('Input.dispatchMouseEvent', { type: 'mouseMoved', ...points[0] }, session);
            await cdp.request('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...points[0] }, session);
            await cdp.request('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...points[1] }, session);
            await waitFor(`${path} && ${path} !== ${JSON.stringify(originalPath)}`);
            await preview();
            await cdp.request('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...points[1] }, session);
        }
        async function assertSubdivisionUnchanged() {
            assert.deepEqual(await evaluate(readPlacementBox), box);
            assert.deepEqual(await evaluate(readCells), cells);
            await waitFor(`${query(rows)}?.value === '2' && ${query(columns)}?.value === '3' && ${query(gap)}?.value === '6'`);
        }
        const seamX = centre + .6 * radius;
        await dragGuide(seamX, centre, assertSubdivisionUnchanged);
        const through = await backup();
        assert.ok(Math.abs(through.grid.edits!['columns-2']!) < .01);
        assert.deepEqual(through.scene, beforeDrag.scene);
        assert.deepEqual(through.grid.subdivisions, beforeDrag.grid.subdivisions);
        await repeatPlacement();
        assert.deepEqual(await backup(), through);
        await dragGuide(centre, seamX, assertSubdivisionUnchanged);
        await assertSubdivisionUnchanged();
        const afterDrag = await backup();
        assert.ok(Math.abs(afterDrag.grid.edits!['columns-2']! - .6) < .01);
        assert.deepEqual(afterDrag.scene, beforeDrag.scene);
        assert.deepEqual(afterDrag.grid.subdivisions, beforeDrag.grid.subdivisions);
        await repeatPlacement();
        assert.deepEqual(await backup(), afterDrag);
        console.log('Verified dragging through and back out of a selected 2 × 3 area keeps its outer box, gap and Place again target.');

        const subdivisionAlignment = await evaluate(`(() => {
            const labels = [...document.querySelectorAll('.grid-area-subdivision > *')].map(element => element.getBoundingClientRect().top);
            const controls = [...document.querySelectorAll('.grid-area-subdivision :is(select, .slider-value)')]
                .map(element => element.getBoundingClientRect());
            return [labels, controls.map(rect => rect.top), controls.map(rect => rect.height)];
        })()`) as number[][];
        for (const values of subdivisionAlignment) {
            assert.equal(values.length, 3);
            assert.ok(Math.max(...values) - Math.min(...values) < 1, JSON.stringify(subdivisionAlignment));
        }
        const wheelPoint = await evaluate(`(() => {
            const rect = ${previewBox};
            const point = new DOMPoint(rect.x.baseVal.value + 12, rect.y.baseVal.value + 12).matrixTransform(rect.getScreenCTM());
            return { x: point.x, y: point.y };
        })()`) as { x: number; y: number };
        const wheel = (deltaY: number, modifiers = 0, timestamp?: number) => cdp.request('Input.dispatchMouseEvent', {
            type: 'mouseWheel', ...wheelPoint, deltaX: 0, deltaY, modifiers, timestamp,
        }, session);
        const waitForCounts = (rowCount: number, columnCount: number) => waitFor(
            `${query(rows)}?.value === '${rowCount}' && ${query(columns)}?.value === '${columnCount}' &&
                ${previewCells}.length === ${rowCount * columnCount}`,
        );
        await cdp.request('Input.dispatchMouseEvent', { type: 'mouseMoved', ...wheelPoint }, session);
        const rowGestureTime = Date.now() / 1_000;
        await wheel(20, 0, rowGestureTime);
        await wheel(20, 0, rowGestureTime);
        assert.equal(await evaluate(`${query(rows)}?.value`), '2');
        await wheel(20, 0, rowGestureTime);
        await waitForCounts(3, 3);
        await delay(120);
        await wheel(-80);
        await waitForCounts(2, 3);
        await delay(120);
        await wheel(80, 8);
        await waitForCounts(2, 4);
        await delay(120);
        await wheel(-80, 8);
        await waitForCounts(2, 3);
        await delay(120);
        await wheel(80);
        await waitForCounts(3, 3);
        const beforeSubdivisionDrag = await backup();
        assert.deepEqual(beforeSubdivisionDrag.scene, beforeDrag.scene);
        const originalCells = (await evaluate(readCells) as string[][]).map(cell => cell.map(Number));
        const rowHandle = '[data-subdivision-axis="rows"][data-subdivision-index="0"]';
        const rowSeamY = (originalCells[0][1] + originalCells[0][3] + originalCells[3][1]) / 2;
        const points = await evaluate(`[0, 8].map(delta => {
            const watch = ${previewBox};
            const point = new DOMPoint(watch.x.baseVal.value + watch.width.baseVal.value / 2, ${rowSeamY} + delta)
                .matrixTransform(watch.getScreenCTM());
            return { x: point.x, y: point.y };
        })`) as { x: number; y: number }[];
        assert.ok(await evaluate(`Boolean(document.elementFromPoint(${points[0].x}, ${points[0].y})?.closest(${JSON.stringify(rowHandle)}))`));
        await mouse('mousePressed', points[0]);
        await mouse('mouseMoved', points[1]);
        await waitFor(`Number(${previewCells}[0]?.getAttribute('height')) === ${originalCells[0][3] + 8}`);
        await mouse('mouseReleased', points[1]);
        const movedCells = (await evaluate(readCells) as string[][]).map(cell => cell.map(Number));
        const expectedCells = originalCells.map(([x, y, width, height], index) =>
            index < 3 ? [x, y, width, height + 8] : index < 6 ? [x, y + 8, width, height - 8] : [x, y, width, height]);
        assert.deepEqual(movedCells, expectedCells);
        for (const [index, [x, y, width, height]] of movedCells.entries()) {
            if (index % 3 < 2) assert.equal(movedCells[index + 1][0] - x - width, 6);
            if (index < 6) assert.equal(movedCells[index + 3][1] - y - height, 6);
        }
        assert.deepEqual(await evaluate(readPlacementBox), box);
        const afterSubdivisionDrag = await backup();
        assert.notDeepEqual(afterSubdivisionDrag.grid, beforeSubdivisionDrag.grid);
        assert.deepEqual(afterSubdivisionDrag.scene, beforeSubdivisionDrag.scene);
        await click(label('Undo'));
        assert.deepEqual(await backup(), beforeSubdivisionDrag);
        const option = 1; // Chrome DevTools modifier bit for Alt/Option.
        const mirroredCells = originalCells.map(([x, y, width, height], index) =>
            index < 3 ? [x, y, width, height + 8] : index < 6 ? [x, y + 8, width, height - 16] : [x, y - 8, width, height + 8]);
        await mouse('mousePressed', points[0], option);
        await mouse('mouseMoved', points[1], option);
        await waitFor(`Number(${previewCells}[3]?.getAttribute('height')) === ${originalCells[3][3] - 16}`);
        await mouse('mouseReleased', points[1], option);
        assert.deepEqual((await evaluate(readCells) as string[][]).map(cell => cell.map(Number)), mirroredCells);
        const afterMirroredDrag = await backup();
        assert.notDeepEqual(afterMirroredDrag.grid, beforeSubdivisionDrag.grid);
        assert.deepEqual(afterMirroredDrag.scene, beforeSubdivisionDrag.scene);
        await click(label('Undo'));
        assert.deepEqual(await backup(), beforeSubdivisionDrag);
        console.log('Verified wheel subdivision counts, independent and Option-mirrored drags, uniform gaps and atomic Undo.');

        async function clickSubdivisionCell(index: number) {
            await waitFor(`${previewCells}[${index}]`);
            const point = await evaluate(`(() => {
                const cell = ${previewCells}[${index}];
                const centre = new DOMPoint(cell.x.baseVal.value + cell.width.baseVal.value / 2,
                    cell.y.baseVal.value + cell.height.baseVal.value / 2).matrixTransform(cell.getScreenCTM());
                return { x: centre.x, y: centre.y };
            })()`) as { x: number; y: number };
            await cdp.request('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point }, session);
            await mouse('mousePressed', point);
            await mouse('mouseReleased', point);
            await waitFor(byText('Select parent area'));
        }
        const cellBox = originalCells[0];
        const expectSelectedCell = (expectedBox = cellBox) =>
            waitFor(`JSON.stringify(${readPlacementBox}) === ${JSON.stringify(JSON.stringify(expectedBox.map(String)))}`);
        await clickSubdivisionCell(0);
        await expectSelectedCell();
        await waitFor(`${query(rows)}?.value === '1' && ${query(columns)}?.value === '1' &&
            ${query(groupPicker)} && ${byText('Add from library')} && ${byText('Fill area')}`);
        await chooseOption(rows, '2');
        await waitFor(`${previewCells}.length === 2`);
        const beforeCellPlacement = await backup();
        assert.deepEqual(beforeCellPlacement.scene, beforeSubdivisionDrag.scene);
        assert.notDeepEqual(beforeCellPlacement.grid, beforeSubdivisionDrag.grid);
        await textButton('Select parent area');
        await waitForCounts(3, 3);
        assert.deepEqual(await evaluate(readPlacementBox), box);
        await save('Nested cells');

        async function openNestedCell() {
            await click(label('Saved designs'));
            await click(label('Open Nested cells'));
            await waitFor(query('.watch-editor') + ".dataset.page==='editor'");
            await selectGridArea(centre + 1, centre);
            await waitForCounts(3, 3);
            await clickSubdivisionCell(0);
            await expectSelectedCell();
            await waitForCounts(2, 1);
        }
        await openNestedCell();
        const cellBaseline = await backup();
        assert.deepEqual(cellBaseline.grid, beforeCellPlacement.grid);
        assert.deepEqual(cellBaseline.scene, { ...beforeCellPlacement.scene, name: 'Nested cells' });
        await textButton('Reset grid');
        await waitFor(`${query(rows)}?.value === '1' && ${query(columns)}?.value === '1' &&
            ${query(gap)}?.value === '0' && ${previewCells}.length === 0 && (${byText('Reset grid')}).disabled`);
        await expectSelectedCell();
        assert.deepEqual(await backup(), { ...cellBaseline, grid: beforeSubdivisionDrag.grid });
        await click(label('Undo'));
        await waitForCounts(2, 1);
        assert.deepEqual(await backup(), cellBaseline);
        console.log('Verified resetting a nested grid area preserves its parent and restores in one Undo.');
        const nestedBox = (await evaluate(readCells) as string[][])[0].map(Number);
        await clickSubdivisionCell(0);
        await expectSelectedCell(nestedBox);
        await textButton('Add from library');
        await fill('.element-picker input[type="search"]', 'divider');
        await click('.element-picker ' + label('Add divider'));
        await waitFor("!document.querySelector('.element-picker[open]')");
        const withDivider = await backup();
        const divider = withDivider.scene.elements.find(element => element.source === 'divider' &&
            !cellBaseline.scene.elements.some(previous => previous.id === element.id));
        assert.ok(divider, 'The library must add a divider to the selected cell');
        assert.deepEqual([divider.x, divider.y, divider.width, divider.height], nestedBox);
        assert.deepEqual(withDivider.grid, cellBaseline.grid);
        assert.deepEqual(withDivider.scene.elements.filter(element => element.id !== divider.id), cellBaseline.scene.elements);
        await selectGridArea(centre + 1, centre);
        await waitForCounts(3, 3);
        await clickSubdivisionCell(1);
        await expectSelectedCell(originalCells[1]);
        const dividerOption = await evaluate(query(`${groupPicker} option[value="element:${divider.id}"]`) + '?.textContent') as string;
        await chooseOption(groupPicker, dividerOption);
        await textButton('Place element');
        await waitFor(`!${query('.grid-area-panel')}`);
        const repositionedDivider = (await backup()).scene.elements.find(element => element.id === divider.id);
        assert.ok(repositionedDivider);
        assert.deepEqual([repositionedDivider.x, repositionedDivider.y, repositionedDivider.width, repositionedDivider.height], originalCells[1]);
        await click(label('Undo'));
        assert.deepEqual(await backup(), withDivider);
        await click(label('Undo'));
        assert.deepEqual(await backup(), cellBaseline);

        await openNestedCell();
        await textButton('Fill area');
        await waitFor(`!${query('.grid-area-panel')}`);
        const withFill = await backup();
        const cellFill = withFill.scene.elements.find(element => element.source === 'areaFill' &&
            !cellBaseline.scene.elements.some(previous => previous.id === element.id));
        assert.ok(cellFill, 'Fill area must add a fill to the selected cell');
        assert.deepEqual([cellFill.x, cellFill.y, cellFill.width, cellFill.height], cellBox);
        assert.deepEqual(withFill.grid, cellBaseline.grid);
        assert.deepEqual(withFill.scene.elements.filter(element => element.id !== cellFill.id), cellBaseline.scene.elements);
        await click(label('Undo'));
        assert.deepEqual(await backup(), cellBaseline);
        console.log('Verified selecting subdivision cells, parent navigation, saved nested settings, adding and placing elements, filling cells, and Undo.');

        const ringGrid = { ...defaultGrid, visible: true, edits: { 'rings-1': .5 } };
        const unplacedRing = { ...dirty, grid: ringGrid };
        await importFile('Ring.deets.json', Buffer.from(serialiseDesign(unplacedRing)));
        const top = { x: centre, y: centre - .8 * radius };
        const right = { x: centre + .8 * radius, y: centre };
        await selectGridArea(top.x, top.y);
        const topBox = await evaluate(readPlacementBox);
        await waitFor(`${query(rows)}?.value === '1' && ${query(columns)}?.value === '1' && ${query(gap)}?.value === '0'`);
        await chooseOption(groupPicker, 'Clock');
        await textButton('Place group');
        await waitFor(`${query('.grid-area-panel [role=alert]')}?.textContent.includes('Unlock every group member')`);
        assert.deepEqual(await backup(), unplacedRing);
        await chooseOption(groupPicker, 'Activity');
        await textButton('Place group');
        await waitFor(byText('Place again'));
        const ringPlaced = await backup();
        assertPairMoved(dirty.scene, ringPlaced.scene);
        const [savedRing] = Object.values(ringPlaced.grid.subdivisions ?? {});
        assert.ok(savedRing?.placementAnchor);
        assert.deepEqual(savedRing, { rows: 1, columns: 1, gap: 0, placementAnchor: savedRing.placementAnchor });
        await selectGridArea(right.x, right.y);
        assert.deepEqual(await evaluate(readPlacementBox), topBox);
        await repeatPlacement();
        assert.deepEqual(await backup(), ringPlaced);
        await click(label('Undo'));
        assert.deepEqual(await backup(), unplacedRing);
        await click(label('Redo'));
        assert.deepEqual(await backup(), ringPlaced);
        await selectGridArea(top.x, top.y);
        await chooseOption(rows, '2');
        await waitFor(`${previewCells}.length === 2`);
        assert.deepEqual((await backup()).scene, ringPlaced.scene);
        await chooseOption(rows, '1');
        await waitFor(`${query(rows)}?.value === '1' && ${query(gap)}?.value === '0'`);
        await selectGridArea(right.x, right.y);
        assert.deepEqual(await evaluate(readPlacementBox), topBox);
        assert.deepEqual(await backup(), ringPlaced);
        const reopenedRing = { ...ringPlaced, scene: { ...ringPlaced.scene, name: 'Ring reset' } };
        await save(reopenedRing.scene.name);
        await click(label('Saved designs'));
        await click(label('Open Ring reset'));
        await waitFor(query('.watch-editor') + ".dataset.page==='editor'");
        await selectGridArea(right.x, right.y);
        assert.deepEqual(await evaluate(readPlacementBox), topBox);
        await chooseOption(groupPicker, 'Activity');
        await textButton('Place group');
        await waitFor(byText('Place again'));
        assert.deepEqual(await backup(), reopenedRing);
        const ringJson = await download('.deets.json', async () => {
            await click(label('Save design'));
            await textButton('Download editable design');
            await textButton('Cancel');
        });
        assert.deepEqual(parseDesign(ringJson.bytes.toString()), reopenedRing);
        const ringFiles = [ringJson];
        if (signed) {
            const ringPrg = await download('.prg', () => click(label('Export Garmin')));
            assert.deepEqual(await readPrgDesign(ringPrg.bytes), reopenedRing);
            ringFiles.push(ringPrg);
        }
        for (const file of ringFiles) {
            await importFile(file.name, file.bytes);
            await selectGridArea(right.x, right.y);
            assert.deepEqual(await evaluate(readPlacementBox), topBox);
            await chooseOption(groupPicker, 'Activity');
            await textButton('Place group');
            await waitFor(byText('Place again'));
            await repeatPlacement();
            assert.deepEqual(await backup(), reopenedRing);
        }
        const positionedWithoutAnchor = { ...ringPlaced, grid: ringGrid };
        await importFile('Positioned ring.deets.json', Buffer.from(serialiseDesign(positionedWithoutAnchor)));
        await selectGridArea(top.x, top.y);
        await chooseOption(groupPicker, 'Activity');
        await textButton('Place group');
        await waitFor(byText('Place again'));
        assert.deepEqual(await backup(), ringPlaced);
        await click(label('Undo'));
        assert.deepEqual(await backup(), positionedWithoutAnchor);
        await openTrail();
        assert.deepEqual(await backup(), dirty);
        console.log('Verified ring placement, locked rejection, atomic Undo and anchor stability after resetting rows, reopening and re-importing.');

        if (signed) {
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
        }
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
