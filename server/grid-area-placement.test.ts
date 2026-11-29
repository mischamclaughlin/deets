import test from 'node:test';
import assert from 'node:assert/strict';
import { placeElementsInArea, placeGroupInArea } from '../src/watch/grid-area-placement.ts';
import { selectGridArea } from '../src/watch/grid-area.ts';
import { defaultGrid } from '../src/watch/grid.ts';
import type { EditorLayout } from '../src/watch/editor-layout.ts';
import { scene as initial } from '../src/watch/scene.ts';
import { callBridge } from './bridge.ts';
import type { Scene, WatchMapping } from '../shared/scene.ts';

const box = { x: 80, y: 150, width: 256, height: 100 };

test('placing text uses the area box and centres native ink without changing typography, colours or layer', async () => {
    const scene: Scene = { ...initial, elements: [
        { ...initial.elements[0], id: 'back' },
        { ...initial.elements[0], id: 'front', backgroundColour: 0, nightBackgroundColour: 0x123456 },
    ] };
    const before = structuredClone(scene);
    const placed = placeElementsInArea(scene, ['front'], box);
    assert.deepEqual(placed.elements.map((item) => item.id), ['back', 'front']);
    assert.equal(placed.elements[0], scene.elements[0]);
    assert.deepEqual(placed.elements[1], { ...scene.elements[1], ...box, boxSizing: 'fixed', align: 'centre', verticalAlign: 'middle' });
    assert.deepEqual(scene, before);
    const mapped = await callBridge<WatchMapping>('layout', { scene: placed });
    assert.deepEqual(mapped.scene, placed);
    const ink = mapped.ops.filter((op) => op.kind === 'bitmap' && op.elementId === 'front');
    const top = Math.min(...ink.map((op) => op.y));
    const bottom = Math.max(...ink.map((op) => op.y + op.height));
    assert.ok(Math.abs((top + bottom) - (2 * box.y + box.height)) <= 1);
});

test('new groups retain their relative arrangement and every box fits the selected area', () => {
    const scene: Scene = { ...initial, elements: [
        { ...initial.elements[0], id: 'value', x: 100, y: 100, width: 100, height: 40 },
        { ...initial.elements[0], id: 'icon', source: 'stepsIcon', x: 76, y: 108, width: 20, height: 20 },
    ] };
    const small = { x: 80, y: 170, width: 150, height: 50 };
    const placed = placeElementsInArea(scene, ['value', 'icon'], small);
    assert.ok(placed.elements[1].x < placed.elements[0].x);
    for (const element of placed.elements) {
        assert.ok(element.x >= small.x && element.y >= small.y);
        assert.ok(element.x + element.width <= small.x + small.width);
        assert.ok(element.y + element.height <= small.y + small.height);
        assert.ok([element.x, element.y, element.width, element.height].every(Number.isInteger));
    }
    assert.equal(placed.elements[1].boxSizing, undefined);
});

test('invalid or missing targets and watch-boundary rings cannot be placed', () => {
    assert.throws(() => placeElementsInArea(initial, [], box), /existing element/);
    assert.throws(() => placeElementsInArea(initial, ['missing'], box), /existing element/);
    assert.throws(() => placeElementsInArea(initial, ['time'], { ...box, width: 0 }), /room/);
    assert.throws(() => placeElementsInArea(initial, ['time'], { ...box, x: .5 }), /room/);
    const ring: Scene = { ...initial, elements: [{ ...initial.elements[0], source: 'secondsRing' }] };
    assert.throws(() => placeElementsInArea(ring, ['time'], box), /watch boundary/);
    assert.deepEqual(initial.elements.map((item) => item.id), ['time']);
});

const placementScene: Scene = { ...initial, elements: [
    { ...initial.elements[0], id: 'below', source: 'label', x: 60, y: 110, width: 18, height: 12 },
    { ...initial.elements[0], id: 'value', source: 'steps', x: 100, y: 68, width: 32, height: 15 },
    { ...initial.elements[0], id: 'left', source: 'label', x: 40, y: 65, width: 20, height: 16 },
    { ...initial.elements[0], id: 'icon', source: 'stepsIcon', activityId: 'value', x: 106, y: 55, width: 12, height: 12 },
    initial.elements[0],
] };
const placementLayout: EditorLayout = { lockedIds: [], groups: [
    { id: 'activity', name: 'Activity', elementIds: ['below', 'value', 'left', 'icon'] },
] };
const cells = [
    { x: 80, y: 150, width: 65, height: 45 },
    { x: 151, y: 150, width: 65, height: 45 },
    { x: 80, y: 201, width: 65, height: 45 },
];

test('cell placement uses visual reading order and assigns one cell to a linked pair without changing layer order', () => {
    const placed = placeGroupInArea(placementScene, placementLayout, 'activity', box, { mode: 'cells', cells });
    assert.deepEqual(placed.elements, [
        { ...placementScene.elements[0], x: 103, y: 217 },
        { ...placementScene.elements[1], x: 167, y: 171 },
        { ...placementScene.elements[2], x: 102, y: 164 },
        { ...placementScene.elements[3], x: 173, y: 158 },
        placementScene.elements[4],
    ]);
    assert.equal(placed.elements[4], placementScene.elements[4]);
    assert.equal(placeGroupInArea(placed, placementLayout, 'activity', box, { mode: 'cells', cells }), placed);
});

test('keep arrangement translates the whole group into the safe rectangle of a curved grid area', () => {
    const size = 416, inset = 16;
    const area = selectGridArea(size, inset, { ...defaultGrid, visible: true, curvedRows: true, edits: { 'rows-1': -.3 } }, { x: 208, y: 240 });
    assert.ok(area);
    assert.equal(area.rectangle, undefined);
    const placed = placeGroupInArea(placementScene, placementLayout, 'activity', area.box, { mode: 'keep' });
    const dx = placed.elements[0].x - placementScene.elements[0].x;
    const dy = placed.elements[0].y - placementScene.elements[0].y;
    assert.ok(dx || dy);
    for (const [index, element] of placed.elements.slice(0, 4).entries()) {
        const original = placementScene.elements[index];
        assert.deepEqual(element, { ...original, x: original.x + dx, y: original.y + dy });
        assert.ok(element.x >= area.box.x && element.x + element.width <= area.box.x + area.box.width);
        assert.ok(element.y >= area.box.y && element.y + element.height <= area.box.y + area.box.height);
        for (const x of [element.x, element.x + element.width]) for (const y of [element.y, element.y + element.height]) {
            const radius = size / 2 - inset;
            assert.ok(Math.hypot(x - size / 2, y - size / 2) <= radius);
            assert.ok(y >= size / 2 - .3 * Math.sqrt(radius ** 2 - (x - size / 2) ** 2));
        }
    }
});

test('invalid group placements reject the entire edit with a remedy', () => {
    const before = structuredClone(placementScene);
    assert.throws(() => placeGroupInArea(placementScene, { ...placementLayout, lockedIds: ['icon'] }, 'activity', box, { mode: 'keep' }), /Unlock every group member/);
    assert.throws(() => placeGroupInArea(placementScene, placementLayout, 'activity', box, { mode: 'cells', cells: cells.slice(0, 2) }), /provide at least 3 cells/);
    assert.throws(() => placeGroupInArea(placementScene, placementLayout, 'activity', box,
        { mode: 'cells', cells: [cells[0], { ...cells[1], height: 12 }, cells[2]] }), /Cell 2 needs 32 × 28 px/);
    assert.throws(() => placeGroupInArea(placementScene, placementLayout, 'activity', { ...box, height: 15 }, { mode: 'keep' }), /at least 92 × 67 px/);
    assert.throws(() => placeGroupInArea(placementScene, placementLayout, 'missing', box, { mode: 'keep' }), /existing group/);
    assert.throws(() => placeGroupInArea(placementScene, placementLayout, 'activity', box,
        { mode: 'cells', cells: [cells[0], { ...cells[1], x: box.x - 1 }, cells[2]] }), /no longer fit/);
    assert.deepEqual(placementScene, before);
});
