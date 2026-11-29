import test from 'node:test';
import assert from 'node:assert/strict';
import type { Scene, WatchMapping } from '../shared/scene.ts';
import { groupLayers } from '../src/watch/editor-layout.ts';
import { arrangeGroupMembers, groupBounds, spacingSlots, type LayoutAction, type SpacingMode } from '../src/watch/layout-geometry.ts';
import { callBridge } from './bridge.ts';

const scene: Scene = { version: 2, name: 'Group arrangement', device: 'epix2pro47mm', background: 0, edgeInset: 16,
    elements: [100, 130, 240].map((x, index) => ({ id: `member${index}`, source: 'label', text: 'X', font: 'widget',
        boxSizing: 'fixed', x, y: 180 + index * 10, width: [20, 40, 30][index], height: 20,
        align: 'left', colour: 0xffffff, nightColour: 0xffffff, visible: 'both' })) };
const ids = scene.elements.map((element) => element.id);
const layout = groupLayers(scene, undefined, ids, 'Stats');
const groupId = layout.groups[0].id;

test('group bounds follow native boxes and reject missing or empty membership', () => {
    assert.deepEqual(groupBounds(scene, ids), { x: 100, y: 180, width: 170, height: 40 });
    assert.deepEqual(groupBounds({ ...scene, elements: scene.elements.map((element) =>
        element.id === ids[0] ? { ...element, x: 90 } : element) }, ids), { x: 90, y: 180, width: 180, height: 40 });
    assert.equal(groupBounds(scene, []), undefined);
    assert.equal(groupBounds(scene, ['missing']), undefined);
    assert.equal(groupBounds(scene, [ids[0], 'missing']), undefined);
});

test('Space between has equal inner gaps for unequal widths', () => {
    const gaps = arrangeGroupMembers(scene, layout, groupId, 'distributeX');
    assert.deepEqual(gaps.elements.map((element) => element.x), [100, 160, 240]);
    assert.deepEqual(groupBounds(gaps, ids), groupBounds(scene, ids));
    gaps.elements.forEach((element, index) => assert.deepEqual(element, { ...scene.elements[index], x: element.x }));
});

for (const [action, position, extent, cross] of [
    ['distributeX', 'x', 'width', 'y'], ['distributeY', 'y', 'height', 'x'],
] as const) {
    test(`${action} fits Between, Around, Evenly and Fill within the selection bounds`, () => {
        const selection: Scene = { ...scene, elements: scene.elements.map((element, index) =>
            ({ ...element, [position]: [100, 125, 200][index], [extent]: 20 })) };
        const results: [SpacingMode, number, number[], number][] = [
            ['between', 0, [100, 150, 200], 20], ['around', 0, [110, 150, 190], 20],
            ['evenly', 0, [115, 150, 185], 20], ['fill', 6, [100, 142, 184], 36],
        ];
        for (const [spacing, gap, positions, size] of results) {
            const next = arrangeGroupMembers(selection, layout, groupId, action, { spacing, gap });
            assert.deepEqual(next.elements.map((element) => element[position]), positions);
            assert.deepEqual(next.elements.map((element) => element[extent]), [size, size, size]);
            assert.deepEqual(next.elements.map((element) => element[cross]), selection.elements.map((element) => element[cross]));
            next.elements.forEach((element, index) =>
                assert.deepEqual(element, { ...selection.elements[index], [position]: positions[index], [extent]: size }));
        }
    });
}

test('fractional slots round cumulatively and preserve the outer edge and configured Fill gaps', () => {
    assert.deepEqual(spacingSlots([20, 20, 20], 121, 'between', 0).map(({ start }) => start), [0, 51, 101]);
    assert.deepEqual(spacingSlots([20, 20, 20], 121, 'around', 0).map(({ start }) => start), [10, 51, 91]);
    assert.deepEqual(spacingSlots([20, 20, 20], 121, 'evenly', 0).map(({ start }) => start), [15, 51, 86]);
    assert.deepEqual(spacingSlots([20, 20, 20], 121, 'fill', 6), [
        { start: 0, size: 36 }, { start: 42, size: 37 }, { start: 85, size: 36 },
    ]);
    assert.throws(() => spacingSlots([20, 20, 20], 120, 'evenly', 16), /reduce the gap/);
    assert.throws(() => spacingSlots([20, 20, 20], 120, 'fill', 60), /each box gets at least one pixel/);
});

test('all six group alignment commands use the bounds captured before arranging', () => {
    const separated: Scene = { ...scene, elements: scene.elements.map((element, index) => ({ ...element, y: [120, 180, 240][index] })) };
    const expected: [LayoutAction, 'x' | 'y', number[]][] = [
        ['left', 'x', [100, 100, 100]], ['centreX', 'x', [175, 165, 170]], ['right', 'x', [250, 230, 240]],
        ['top', 'y', [120, 120, 120]], ['centreY', 'y', [180, 180, 180]], ['bottom', 'y', [240, 240, 240]],
    ];
    const outside = { ...scene.elements[0], id: 'outside' };
    const original: Scene = { ...separated, elements: [...separated.elements, outside] };
    for (const [action, axis, positions] of expected) {
        const next = arrangeGroupMembers(original, layout, groupId, action);
        assert.deepEqual(next.elements.slice(0, 3).map((element) => element[axis]), positions);
        assert.equal(next.elements[3], outside);
        next.elements.slice(0, 3).forEach((element, index) =>
            assert.deepEqual(element, { ...separated.elements[index], [axis]: positions[index] }));
    }
});

test('every group alignment rejects overlapping results atomically, including linked members', () => {
    for (const action of ['left', 'centreX', 'right', 'top', 'centreY', 'bottom'] as const) {
        const horizontal = ['left', 'centreX', 'right'].includes(action);
        const original: Scene = { ...scene, elements: scene.elements.map((element, index) =>
            ({ ...element, x: horizontal ? [100, 160, 240][index] : 150,
                y: horizontal ? 180 : [120, 180, 240][index] })) };
        const before = structuredClone(original);
        assert.throws(() => arrangeGroupMembers(original, layout, groupId, action), /overlap group members/);
        assert.deepEqual(original, before);
    }
    const linked: Scene = { ...scene, elements: scene.elements.map((element, index) => index === 0
        ? { ...element, source: 'steps' } : index === 1
            ? { ...element, source: 'stepsIcon', activityId: ids[0], x: 105, y: 185 } : element) };
    assert.throws(() => arrangeGroupMembers(linked, layout, groupId, 'top'), /overlap group members/);
});

test('group alignment permits touching edges without overlapping native boxes', () => {
    const touching: Scene = { ...scene, elements: scene.elements.map((element, index) => ({ ...element, y: 160 + index * 20 })) };
    assert.doesNotThrow(() => arrangeGroupMembers(touching, layout, groupId, 'left'));
});

test('spacing moves an activity pair as a rigid unit without changing links or stacking', () => {
    const activity: Scene = { ...scene, elements: scene.elements.map((element, index) => index === 0
        ? { ...element, source: 'steps', moveTogether: true }
        : index === 1 ? { ...element, source: 'stepsIcon', activityId: ids[0] } : element) };
    const beforeScene = structuredClone(activity), beforeLayout = structuredClone(layout);
    const next = arrangeGroupMembers(activity, layout, groupId, 'distributeX', { spacing: 'around' });
    assert.deepEqual(next.elements.map((element) => element.x), [118, 148, 223]);
    assert.equal(next.elements[0].moveTogether, true);
    assert.equal(next.elements[1].activityId, ids[0]);
    assert.deepEqual(next.elements.map((element) => element.id), ids);
    assert.deepEqual(activity, beforeScene);
    assert.deepEqual(layout, beforeLayout);
    const partial = { ...layout, groups: [{ ...layout.groups[0], elementIds: [ids[0], ids[2]] }] };
    assert.throws(() => arrangeGroupMembers(activity, partial, groupId, 'left'), /linked activity parts/);
    const detached: Scene = { ...activity, elements: activity.elements.map((element, index) =>
        index ? element : { ...element, moveTogether: false }) };
    const separate = arrangeGroupMembers(detached, partial, groupId, 'distributeX');
    assert.equal(separate.elements[1], activity.elements[1]);
});

test('unavailable arrangements reject atomically and explain the reason', () => {
    const before = structuredClone(scene);
    assert.throws(() => arrangeGroupMembers(scene, { ...layout, lockedIds: [ids[1]] }, groupId, 'left'), /Unlock/);
    assert.throws(() => arrangeGroupMembers(scene, layout, 'missing', 'left'), /existing group/);
    assert.throws(() => arrangeGroupMembers(scene, layout, groupId, 'invalid' as LayoutAction), /alignment/);
    const overlapping: Scene = { ...scene, elements: scene.elements.map((element, index) =>
        ({ ...element, x: [100, 110, 120][index], width: 40 })) };
    assert.throws(() => arrangeGroupMembers(overlapping, layout, groupId, 'distributeX'), /avoid overlap/);
    const protruding: Scene = { ...scene, elements: scene.elements.map((element, index) =>
        ({ ...element, x: [170, 100, 270][index], width: [20, 300, 20][index] })) };
    assert.throws(() => arrangeGroupMembers(protruding, layout, groupId, 'distributeX', { spacing: 'around' }), /avoid overlap/);
    assert.deepEqual(scene, before);
});

test('group spacing reaches native validation with unchanged boxes and exact arranged positions', async () => {
    const next = arrangeGroupMembers(scene, layout, groupId, 'distributeX', { spacing: 'evenly' });
    const mapped = await callBridge<WatchMapping>('layout', { scene: next });
    assert.deepEqual(mapped.scene, next);
    assert.deepEqual(mapped.areas.map((area) => area.x), [120, 160, 220]);
});

const liveScene: Scene = { ...scene, elements: scene.elements.map((element, index) => ({ ...element,
    x: [111, 148, 194][index], y: [128, 158, 161][index], width: [185, 112, 20][index], height: [87, 26, 20][index],
    ...(index === 1 ? { source: 'steps' as const, moveTogether: true } :
        index === 2 ? { source: 'stepsIcon' as const, activityId: ids[1], boxSizing: undefined } : {}),
})) };

test('an explicit area accommodates linked artwork with pre-existing internal overlap', async () => {
    const target = { x: 100, y: 118, width: 216, height: 180 };
    const next = arrangeGroupMembers(liveScene, layout, groupId, 'distributeY', { spacing: 'between' }, target);
    assert.deepEqual(next.elements.map(({ y }) => y), [118, 272, 275]);
    assert.equal(next.elements[2].x - next.elements[1].x, liveScene.elements[2].x - liveScene.elements[1].x);
    assert.deepEqual(next.elements.map(({ width, height }) => [width, height]),
        liveScene.elements.map(({ width, height }) => [width, height]));
    const mapped = await callBridge<WatchMapping>('layout', { scene: next });
    assert.deepEqual(mapped.scene, JSON.parse(JSON.stringify(next)));
});

test('Fill marks automatic text boxes fixed and requires enough room for an unchanged linked pair', async () => {
    const automatic: Scene = { ...scene, elements: scene.elements.map((element) => ({ ...element, boxSizing: 'hug' })) };
    const filled = arrangeGroupMembers(automatic, layout, groupId, 'distributeX', { spacing: 'fill', gap: 1 });
    assert.deepEqual(filled.elements.map(({ boxSizing, width }) => [boxSizing, width]), [['fixed', 56], ['fixed', 56], ['fixed', 56]]);
    assert.deepEqual((await callBridge<WatchMapping>('layout', { scene: filled })).scene, filled);
    assert.throws(() => arrangeGroupMembers(liveScene, layout, groupId, 'distributeX', { spacing: 'fill' }),
        /fit the linked layers|overlap/);
});
