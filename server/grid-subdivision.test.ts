import test from 'node:test';
import assert from 'node:assert/strict';
import { devices } from '../shared/scene.ts';
import { parseDesign, serialiseDesign } from '../src/watch/design-file.ts';
import { createEditorState, reduceEditor } from '../src/watch/editor-document.ts';
import { mergeGridAreas } from '../src/watch/grid-area-selection.ts';
import { selectGridArea } from '../src/watch/grid-area.ts';
import { fillGridArea } from '../src/watch/grid-area-fill.ts';
import { getGridSubdivision, gridAreaSubdivisionKey, gridSubdivisionAreas, gridSubdivisionCells, gridSubdivisionSeams, moveGridSubdivisionSeam,
    refreshGridArea, refreshGridAreaSelection, rememberGridPlacementAnchor, resizeGridSubdivision, setGridSubdivision } from '../src/watch/grid-subdivision.ts';
import { defaultGrid, editGridLine, setGridLineGaps, setGridLineMirrors, type GridSettings } from '../src/watch/grid.ts';
import { scene } from '../src/watch/scene.ts';

const subdivision = { rows: 2, columns: 3, gap: 6 };
const size = devices[scene.device], inset = scene.edgeInset ?? 0;
const centre = size / 2, radius = centre - inset;
const fixture: GridSettings = { ...defaultGrid, visible: true, edits: {
    'rows-1': -.4, 'rows-2': .4, 'columns-1': -.4, 'columns-2': 0, 'columns-3': .4,
} };
const leftPoint = { x: centre - radius / 5, y: centre };
const rightPoint = { x: centre + radius / 5, y: centre };

test('subdivisions split the safe box in reading order with exact gaps and no outer padding', () => {
    assert.deepEqual(gridSubdivisionCells({ x: 5, y: 10, width: 120, height: 80 }, subdivision), [
        { x: 5, y: 10, width: 36, height: 37 }, { x: 47, y: 10, width: 36, height: 37 }, { x: 89, y: 10, width: 36, height: 37 },
        { x: 5, y: 53, width: 36, height: 37 }, { x: 47, y: 53, width: 36, height: 37 }, { x: 89, y: 53, width: 36, height: 37 },
    ]);
    const uneven = gridSubdivisionCells({ x: 0, y: 0, width: 14, height: 5 }, { rows: 2, columns: 3, gap: 2 });
    assert.deepEqual(uneven.map(({ width, height }) => [width, height]), [[3, 2], [4, 2], [3, 2], [3, 1], [4, 1], [3, 1]]);
    assert.deepEqual(gridSubdivisionCells({ x: 0, y: 0, width: 14, height: 5 }, subdivision), []);
});

test('dragged seams resize adjacent cells and keep an identical gap everywhere', () => {
    const box = { x: 5, y: 10, width: 120, height: 80 };
    const start = { rows: 3, columns: 3, gap: 5 };
    const startRows = gridSubdivisionSeams(box, start, 'rows');
    const startColumns = gridSubdivisionSeams(box, start, 'columns');
    const rows = moveGridSubdivisionSeam(box, start, 'rows', 0, startRows[0] + 10);
    const both = moveGridSubdivisionSeam(box, rows, 'columns', 1, startColumns[1] - 13);
    assert.deepEqual(gridSubdivisionSeams(box, both, 'rows'), [startRows[0] + 10, startRows[1]]);
    assert.deepEqual(gridSubdivisionSeams(box, both, 'columns'), [startColumns[0], startColumns[1] - 13]);
    const cells = gridSubdivisionCells(box, both);
    for (let index = 0; index < cells.length; index++) {
        const cell = cells[index];
        if (index % 3 !== 2) assert.equal(cells[index + 1].x - (cell.x + cell.width), start.gap);
        if (index < 6) assert.equal(cells[index + 3].y - (cell.y + cell.height), start.gap);
    }
    assert.equal(cells[0].x, box.x);
    assert.equal(cells[0].y, box.y);
    assert.equal(cells[8].x + cells[8].width, box.x + box.width);
    assert.equal(cells[8].y + cells[8].height, box.y + box.height);

    const clamped = moveGridSubdivisionSeam(box, both, 'rows', 0, 1000);
    const clampedCells = gridSubdivisionCells(box, clamped);
    assert.equal(clampedCells[3].height, 1);
    assert.equal(gridSubdivisionSeams(box, clamped, 'rows')[1], startRows[1]);
    assert.equal(moveGridSubdivisionSeam(box, clamped, 'rows', 0, 1000), clamped);
    assert.equal(moveGridSubdivisionSeam(box, clamped, 'rows', 2, 0), clamped);
});

test('mirrored seam moves clamp both dividers together and preserve fixed gaps', () => {
    const box = { x: 10, y: 5, width: 79, height: 60 };
    const start = { rows: 3, columns: 5, gap: 3, columnSeams: [.14, .29, .6, .85] };
    const [top, bottom] = gridSubdivisionSeams(box, start, 'rows');
    const inward = moveGridSubdivisionSeam(box, start, 'rows', 0, bottom, true);
    const [movedTop, movedBottom] = gridSubdivisionSeams(box, inward, 'rows');
    assert.equal(movedTop - top, bottom - movedBottom);
    const middle = gridSubdivisionCells(box, inward)[5];
    assert.equal(middle.height, 2);
    assert.equal(movedBottom - movedTop, start.gap + middle.height);
    assert.equal(moveGridSubdivisionSeam(box, inward, 'rows', 0, bottom, true), inward);

    const outward = moveGridSubdivisionSeam(box, start, 'rows', 1, 100, true);
    assert.deepEqual(gridSubdivisionSeams(box, outward, 'rows'), [top - 17, bottom + 17]);
    assert.equal(gridSubdivisionCells(box, outward)[0].height, 1);
    assert.equal(gridSubdivisionCells(box, outward)[10].height, 1);
    const columns = gridSubdivisionSeams(box, start, 'columns');
    const paired = moveGridSubdivisionSeam(box, start, 'columns', 0, columns[0] + 4, true);
    assert.deepEqual(gridSubdivisionSeams(box, paired, 'columns'), [columns[0] + 4, columns[1], columns[2], columns[3] - 4]);
    assert.deepEqual(gridSubdivisionSeams(box, paired, 'rows'), [top, bottom]);
});

test('adjusting counts and gaps keeps the other axis proportional and clamps the gap to fit', () => {
    const box = { x: 0, y: 0, width: 38, height: 52 };
    const start = { rows: 2, columns: 3, gap: 7 };
    const rows = moveGridSubdivisionSeam(box, start, 'rows', 0, 13.5);
    const both = moveGridSubdivisionSeam(box, rows, 'columns', 1, 18.5);
    const next = resizeGridSubdivision(box, both, { columns: 8 });
    assert.equal(next.rows, both.rows);
    assert.equal(next.columns, 8);
    assert.equal(next.gap, 4);
    assert.deepEqual(next.rowSeams, both.rowSeams);
    assert.equal(next.columnSeams, undefined);
    const compactBox = { ...box, width: 25, height: 20 };
    const compact = resizeGridSubdivision(compactBox, next, { gap: 20 });
    assert.equal(compact.gap, 2);
    assert.equal(gridSubdivisionCells(compactBox, compact).length, 16);
    const [seam] = gridSubdivisionSeams(compactBox, compact, 'rows');
    assert.equal(seam, Math.round(10 / 45 * (20 - 2)) + 1);
});

test('custom subdivision seams round-trip, undo atomically and reject malformed data', () => {
    const area = selectGridArea(size, inset, fixture, leftPoint)!;
    const current = setGridSubdivision(fixture, area, subdivision);
    const [origin] = gridSubdivisionSeams(area.box, subdivision, 'rows');
    const moved = moveGridSubdivisionSeam(area.box, subdivision, 'rows', 0, origin + 15);
    const edited = setGridSubdivision(current, area, moved);
    const reopened = parseDesign(serialiseDesign({ scene, grid: edited }));
    assert.deepEqual(getGridSubdivision(reopened.grid, area), moved);
    assert.deepEqual(gridSubdivisionSeams(area.box, getGridSubdivision(reopened.grid, area), 'rows'), [origin + 15]);
    assert.equal(setGridSubdivision(edited, area, structuredClone(moved)), edited);

    let state = reduceEditor(createEditorState(scene), { type: 'edit', change: (document) => ({ ...document, grid: current }) });
    state = reduceEditor(state, { type: 'edit', change: (document) => ({ ...document, grid: edited }) });
    assert.equal(state.history.present.scene, scene);
    assert.equal(reduceEditor(state, { type: 'undo' }).history.present.grid, current);
    const saved = JSON.parse(serialiseDesign({ scene, grid: edited }));
    for (const columnSeams of [[.4], [.5, .5], [.7, .3], [0, .7], [.3, 1], ['.3', .7]]) {
        const grid = { ...edited, subdivisions: { [gridAreaSubdivisionKey(area)!]: { ...moved, columnSeams } } };
        assert.throws(() => parseDesign(JSON.stringify({ ...saved, grid })), /invalid grid subdivisions/);
    }
});

test('subdivision cells have their own placement boxes, fills and saved subdivisions', () => {
    const parent = selectGridArea(size, inset, fixture, leftPoint)!;
    assert.deepEqual(gridSubdivisionAreas(fixture, parent), []);
    const withCells = setGridSubdivision(fixture, parent, subdivision);
    const children = gridSubdivisionAreas(withCells, parent);
    assert.deepEqual(children.map(({ box }) => box), gridSubdivisionCells(parent.box, subdivision));
    assert.equal(new Set(children.map(({ subdivisionKey }) => subdivisionKey)).size, 6);
    const child = children[1];
    assert.equal(child.parentArea, parent);
    const filled = fillGridArea(scene, child.box, [child], 0xffffff, true, 'cell-fill').elements[0];
    const { x, y, width, height } = child.box;
    assert.deepEqual([filled.x, filled.y, filled.width, filled.height], [x, y, width, height]);
    assert.deepEqual(filled.areaFill, { width, height, rectangles: [[0, 0, width, height]] });

    const settings = { rows: 2, columns: 1, gap: 3 };
    const grid = setGridSubdivision(withCells, child, settings);
    const grandchild = gridSubdivisionAreas(grid, child)[0];
    const grandchildSettings = { rows: 1, columns: 2, gap: 1 };
    const saved = setGridSubdivision(grid, grandchild, grandchildSettings);
    const reopened = parseDesign(serialiseDesign({ scene, grid: saved })).grid;
    const reopenedParent = selectGridArea(size, inset, reopened, leftPoint)!;
    const reopenedChild = gridSubdivisionAreas(reopened, reopenedParent)[1];
    const reopenedGrandchild = gridSubdivisionAreas(reopened, reopenedChild)[0];
    assert.equal(reopenedChild.subdivisionKey, child.subdivisionKey);
    assert.deepEqual(getGridSubdivision(reopened, reopenedChild), settings);
    assert.deepEqual(getGridSubdivision(reopened, reopenedGrandchild), grandchildSettings);
    assert.deepEqual(getGridSubdivision(reopened, parent), subdivision);
    assert.deepEqual(getGridSubdivision(reopened, children[2]), { rows: 1, columns: 1, gap: 0 });
});

test('nested cells track their parent through seam and guide edits and disappear when their grid is reset', () => {
    const parent = selectGridArea(size, inset, fixture, leftPoint)!;
    const grid = setGridSubdivision(fixture, parent, subdivision);
    const child = gridSubdivisionAreas(grid, parent)[1];
    const nested = { rows: 2, columns: 1, gap: 2 };
    const withNested = setGridSubdivision(grid, child, nested);
    const grandchild = gridSubdivisionAreas(withNested, child)[0];
    assert.equal(refreshGridArea(size, inset, withNested, grandchild), grandchild);

    const origin = gridSubdivisionSeams(parent.box, subdivision, 'columns')[0];
    const updated = moveGridSubdivisionSeam(parent.box, subdivision, 'columns', 0, origin - 6);
    const seamed = setGridSubdivision(withNested, parent, updated);
    const refreshed = refreshGridAreaSelection(size, inset, seamed, [grandchild])?.[0];
    assert.equal(refreshed?.subdivisionKey, grandchild.subdivisionKey);
    assert.notDeepEqual(refreshed?.box, grandchild.box);
    const moved = editGridLine(size, inset, seamed, 'columns-2', -.1);
    const movedChild = refreshGridArea(size, inset, moved, child)!;
    assert.ok(movedChild.parentArea!.box.width < parent.box.width);
    assert.deepEqual(getGridSubdivision(moved, movedChild), nested);

    const reset = setGridSubdivision(moved, movedChild.parentArea!, { rows: 1, columns: 1, gap: 0 });
    assert.equal(reset.subdivisions, undefined);
    assert.equal(refreshGridAreaSelection(size, inset, reset, [grandchild]), undefined);
    assert.throws(() => setGridSubdivision(reset, child, nested), /select a valid grid area/i);
    const malformed = { ...withNested, subdivisions: { [child.subdivisionKey!]: nested } };
    assert.throws(() => parseDesign(serialiseDesign({ scene, grid: malformed })), /invalid grid area reference/);
});

test('independent area settings round-trip in editable documents while older files keep the default', () => {
    const left = selectGridArea(size, inset, fixture, leftPoint)!;
    const right = selectGridArea(size, inset, fixture, rightPoint)!;
    assert.deepEqual(getGridSubdivision(fixture, left), { rows: 1, columns: 1, gap: 0 });
    const first = setGridSubdivision(fixture, left, subdivision);
    const grid = setGridSubdivision(first, right, { rows: 1, columns: 3, gap: 2 });
    const legacy = parseDesign(serialiseDesign({ scene, grid: fixture }));
    assert.deepEqual(legacy.grid, fixture);
    const reopened = parseDesign(serialiseDesign({ scene, grid }));
    const reselected = selectGridArea(size, inset, reopened.grid, { ...leftPoint, y: centre - 5 })!;
    assert.deepEqual(getGridSubdivision(reopened.grid, reselected), subdivision);
    assert.deepEqual(getGridSubdivision(reopened.grid, right), { rows: 1, columns: 3, gap: 2 });
    assert.deepEqual(reopened.scene, scene);
    const malformed = { ...grid, subdivisions: { [gridAreaSubdivisionKey(left)!]: { ...subdivision, gap: -1 } } };
    assert.throws(() => parseDesign(serialiseDesign({ scene, grid: malformed })), /invalid grid subdivisions/);
});

test('guide movement, unrelated guide insertion and Mirror preserve the affected area reference', () => {
    const left = selectGridArea(size, inset, fixture, leftPoint)!;
    const grid = setGridSubdivision(fixture, left, subdivision);
    const moved = editGridLine(size, inset, grid, 'columns-2', -.3);
    const movedArea = refreshGridArea(size, inset, moved, left)!;
    assert.ok(movedArea.box.width < left.box.width);
    assert.equal(gridAreaSubdivisionKey(movedArea), gridAreaSubdivisionKey(left));
    assert.deepEqual(getGridSubdivision(moved, movedArea), subdivision);
    const unrelated = { ...moved, edits: { ...moved.edits, 'columns-4': .6 } };
    const refound = selectGridArea(size, inset, unrelated, { x: centre - radius * .35, y: centre })!;
    assert.equal(gridAreaSubdivisionKey(refound), gridAreaSubdivisionKey(left));
    const bandGrid = setGridLineGaps(size, inset, grid, ['columns-2'], 20);
    const stretchedLeft = refreshGridArea(size, inset, bandGrid, left)!;
    assert.equal(gridAreaSubdivisionKey(stretchedLeft), gridAreaSubdivisionKey(left));
    assert.deepEqual(getGridSubdivision(bandGrid, stretchedLeft), subdivision);
    const band = selectGridArea(size, inset, bandGrid, { x: centre, y: centre })!;
    const mirrored = setGridLineMirrors(setGridSubdivision(bandGrid, band, { ...subdivision, columns: 2 }), ['columns-2'], true);
    const mirroredArea = refreshGridArea(size, inset, mirrored, band)!;
    assert.deepEqual(mirroredArea.box, band.box);
    assert.deepEqual(getGridSubdivision(mirrored, mirroredArea), { ...subdivision, columns: 2 });
    const collapsed = setGridLineGaps(size, inset, mirrored, ['columns-2'], 0);
    assert.equal(refreshGridArea(size, inset, collapsed, band), undefined);
    const reopened = parseDesign(serialiseDesign({ scene, grid: collapsed }));
    assert.deepEqual(reopened.grid.subdivisions, grid.subdivisions);
});

test('combined rectangular areas use their outer guides as their saved reference', () => {
    const left = selectGridArea(size, inset, fixture, leftPoint)!;
    const right = selectGridArea(size, inset, fixture, rightPoint)!;
    const combined = mergeGridAreas(size, inset, [left, right]).area!;
    const reversed = mergeGridAreas(size, inset, [right, left]).area!;
    assert.equal(gridAreaSubdivisionKey(combined), gridAreaSubdivisionKey(reversed));
    assert.notEqual(gridAreaSubdivisionKey(combined), gridAreaSubdivisionKey(left));
    const grid = setGridSubdivision(fixture, combined, subdivision);
    const removedSeam = editGridLine(size, inset, grid, 'columns-2', null);
    const single = selectGridArea(size, inset, removedSeam, leftPoint)!;
    assert.deepEqual(getGridSubdivision(removedSeam, single), subdivision);
    const refreshed = refreshGridAreaSelection(size, inset, removedSeam, [left, right]);
    assert.equal(refreshed?.length, 1);
    assert.equal(gridAreaSubdivisionKey(refreshed?.[0]), gridAreaSubdivisionKey(combined));
});

test('curved areas subdivide only the safe rectangle, with independent settings in disconnected lobes', () => {
    const ringGrid = { ...defaultGrid, visible: true, curvedRows: true,
        edits: { 'rows-1': -.2, 'rows-2': .2, 'rings-1': .6 } };
    const left = selectGridArea(size, inset, ringGrid, { x: centre - radius * .8, y: centre })!;
    const right = selectGridArea(size, inset, ringGrid, { x: centre + radius * .8, y: centre })!;
    assert.notEqual(gridAreaSubdivisionKey(left), gridAreaSubdivisionKey(right));
    const grid = setGridSubdivision(ringGrid, left, subdivision);
    assert.deepEqual(getGridSubdivision(grid, right), { rows: 1, columns: 1, gap: 0 });
    const cells = gridSubdivisionCells(left.box, getGridSubdivision(grid, left));
    assert.equal(cells.length, 6);
    for (const cell of cells) {
        assert.ok(cell.x >= left.box.x && cell.x + cell.width <= left.box.x + left.box.width);
        assert.ok(cell.y >= left.box.y && cell.y + cell.height <= left.box.y + left.box.height);
    }
});

test('editing a subdivision or removing its defining guide changes only grid history', () => {
    const left = selectGridArea(size, inset, fixture, leftPoint)!;
    let state = reduceEditor(createEditorState(scene), { type: 'edit', change: (document) => ({ ...document, grid: fixture }) });
    state = reduceEditor(state, { type: 'edit', change: (document) => ({ ...document, grid: setGridSubdivision(document.grid, left, subdivision) }) });
    state = reduceEditor(state, { type: 'edit', change: (document) => ({ ...document, grid: setGridSubdivision(document.grid, left, { ...subdivision, gap: 8 }) }) });
    assert.equal(state.history.present.scene, scene);
    assert.equal(getGridSubdivision(state.history.present.grid, left).gap, 8);
    state = reduceEditor(state, { type: 'edit', change: (document) => ({ ...document,
        grid: editGridLine(size, inset, document.grid, 'columns-2', null) }) });
    assert.equal(state.history.present.grid.subdivisions, undefined);
    assert.equal(state.history.present.scene, scene);
    assert.equal(getGridSubdivision(reduceEditor(state, { type: 'undo' }).history.present.grid, left).gap, 8);
});

test('a guide crossing an area retains its configured outer rectangle in both directions', () => {
    const outside = editGridLine(size, inset, fixture, 'columns-2', .6);
    const area = selectGridArea(size, inset, outside, { x: centre + 1, y: centre })!;
    assert.deepEqual([area.box.width, area.box.height], [152, 152]);
    const configured = setGridSubdivision(outside, area, subdivision);
    const through = editGridLine(size, inset, configured, 'columns-2', 0);
    const halves = refreshGridAreaSelection(size, inset, through, [area]);
    assert.equal(halves?.length, 2);
    const combined = mergeGridAreas(size, inset, halves!).area!;
    assert.equal(gridAreaSubdivisionKey(combined), gridAreaSubdivisionKey(area));
    assert.deepEqual(combined.box, area.box);
    assert.deepEqual(getGridSubdivision(through, combined), subdivision);

    const back = editGridLine(size, inset, through, 'columns-2', .6);
    const restored = refreshGridAreaSelection(size, inset, back, halves!);
    assert.equal(restored?.length, 1);
    assert.deepEqual(restored?.[0].box, area.box);
    assert.deepEqual(getGridSubdivision(back, restored?.[0]), subdivision);

    const missingEdge = editGridLine(size, inset, through, 'columns-1', null);
    assert.equal(refreshGridAreaSelection(size, inset, missingEdge, halves!), undefined);
    const band = setGridLineGaps(size, inset, through, ['columns-2'], 12);
    const thirds = refreshGridAreaSelection(size, inset, band, halves!);
    assert.equal(thirds?.length, 3);
    assert.deepEqual(mergeGridAreas(size, inset, thirds!).area?.box, area.box);
    const curvedSeam = { ...through, edits: { ...through.edits, 'rings-1': .25 } };
    assert.equal(refreshGridAreaSelection(size, inset, curvedSeam, halves!), undefined);
});

test('an annulus reuses the configured placement box from another side and after editable reopen', () => {
    const ringGrid = { ...defaultGrid, visible: true, edits: { 'rings-1': .6 } };
    const topPoint = { x: centre, y: centre - radius * .8 };
    const rightPoint = { x: centre + radius * .8, y: centre };
    const top = selectGridArea(size, inset, ringGrid, topPoint)!;
    const right = selectGridArea(size, inset, ringGrid, rightPoint)!;
    assert.equal(gridAreaSubdivisionKey(top), gridAreaSubdivisionKey(right));
    assert.notDeepEqual(top.box, right.box);
    const configured = setGridSubdivision(ringGrid, top, subdivision);
    assert.deepEqual(selectGridArea(size, inset, configured, rightPoint)?.box, top.box);

    const reopened = parseDesign(serialiseDesign({ scene, grid: configured }));
    const reselected = selectGridArea(size, inset, reopened.grid, rightPoint)!;
    assert.deepEqual(reselected.box, top.box);
    assert.deepEqual(gridSubdivisionCells(reselected.box, getGridSubdivision(reopened.grid, reselected)),
        gridSubdivisionCells(top.box, subdivision));
});

test('a placement anchor survives resetting rows to their default and reopening the design', () => {
    const ringGrid = { ...defaultGrid, visible: true, edits: { 'rings-1': .6 } };
    const legacy = parseDesign(serialiseDesign({ scene, grid: ringGrid }));
    const topPoint = { x: centre, y: centre - radius * .8 };
    const rightPoint = { x: centre + radius * .8, y: centre };
    const top = selectGridArea(size, inset, legacy.grid, topPoint)!;
    const right = selectGridArea(size, inset, legacy.grid, rightPoint)!;
    assert.equal(legacy.grid.subdivisions, undefined);
    assert.notDeepEqual(top.box, right.box);

    const anchored = rememberGridPlacementAnchor(legacy.grid, top);
    assert.ok(top.placementAnchor);
    assert.deepEqual(getGridSubdivision(anchored, top), { rows: 1, columns: 1, gap: 0, placementAnchor: top.placementAnchor });
    assert.equal(rememberGridPlacementAnchor(anchored, right), anchored);
    assert.equal(legacy.grid.subdivisions, undefined);

    let state = reduceEditor(createEditorState(scene), { type: 'import', document: { scene, grid: anchored } });
    for (const rows of [2, 1]) {
        state = reduceEditor(state, { type: 'edit', change: (document) => ({ ...document,
            grid: setGridSubdivision(document.grid, top, { rows, columns: 1, gap: 0 }),
        }) });
        assert.equal(state.history.present.scene, scene);
    }
    const reset = state.history.present;
    assert.deepEqual(getGridSubdivision(reset.grid, top), getGridSubdivision(anchored, top));
    assert.deepEqual(selectGridArea(size, inset, reset.grid, rightPoint)?.box, top.box);

    const reopened = parseDesign(serialiseDesign(reset));
    const reselected = selectGridArea(size, inset, reopened.grid, rightPoint)!;
    assert.deepEqual(reselected.box, top.box);
    assert.deepEqual(gridSubdivisionCells(reselected.box, getGridSubdivision(reopened.grid, reselected)), [top.box]);
});

test('a straight seam preserves the placement target of a cell clipped by the watch circle', () => {
    const grid = { ...defaultGrid, visible: true, edits: { 'rows-1': 0 } };
    const area = selectGridArea(100, 0, grid, { x: 36, y: 30 })!;
    assert.equal(area.rectangle, undefined);
    const split = { ...grid, edits: { ...grid.edits, 'columns-1': 0 } };
    const cells = refreshGridAreaSelection(100, 0, split, [area])!;
    assert.equal(cells.length, 2);
    const combined = mergeGridAreas(100, 0, cells).area;
    assert.equal(combined?.subdivisionKey, area.subdivisionKey);
    assert.deepEqual(combined?.box, area.box);
});

test('a ring keeps its configured side when a guide leaves a larger safe box elsewhere', () => {
    const grid = { ...defaultGrid, visible: true, edits: { 'rings-1': .5, 'rows-1': -.9 } };
    const top = selectGridArea(100, 0, grid, { x: 50, y: 8 })!;
    const configured = setGridSubdivision(grid, top, subdivision);
    const moved = editGridLine(100, 0, configured, 'rows-1', -.7);
    const rightPoint = { x: 85, y: 50 };
    const preferred = selectGridArea(100, 0, moved, rightPoint)!;
    const largest = selectGridArea(100, 0, { ...moved, subdivisions: undefined }, rightPoint)!;
    assert.equal(preferred.subdivisionKey, top.subdivisionKey);
    assert.equal(largest.subdivisionKey, top.subdivisionKey);
    assert.ok(preferred.box.y + preferred.box.height <= 25);
    assert.ok(preferred.box.width * preferred.box.height < largest.box.width * largest.box.height);
    const malformed = { ...configured, subdivisions: {
        [top.subdivisionKey!]: { ...subdivision, placementAnchor: { x: 1.1, y: .2 } },
    } };
    assert.throws(() => parseDesign(serialiseDesign({ scene, grid: malformed })), /invalid grid subdivisions/);
});
