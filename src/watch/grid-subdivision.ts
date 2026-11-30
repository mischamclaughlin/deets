import { gridAreaBoundaries, gridAreaSignature, gridBoundaryDistance, selectGridArea, signedGridBoundaryId, type GridArea, type GridAreaBox, type GridPlacementAnchor } from './grid-area.ts';
import { mergeGridAreas } from './grid-area-selection.ts';
import type { GridSettings } from './grid.ts';

export type GridSubdivisionAxis = 'rows' | 'columns';

export interface GridSubdivision {
    rows: number;
    columns: number;
    gap: number;
    /** Internal cuts as fractions of the axis length left after subtracting all gaps. */
    rowSeams?: number[];
    columnSeams?: number[];
    placementAnchor?: GridPlacementAnchor;
}

export const maxGridSubdivisionCount = 40;
const maxSavedSubdivisions = 256;
const maxGap = 1024;
const defaultSubdivision: GridSubdivision = { rows: 1, columns: 1, gap: 0 };
const signedEdgePattern = /^(rows|columns|rings)-[1-9]\d*(?:-mirror)*:(near|far)[+-]$/;
const wholeNumber = (value: unknown, minimum: number, maximum: number) =>
    typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum;

function validateSubdivision(value: unknown): value is GridSubdivision {
    if (!value || typeof value !== 'object' || Array.isArray(value)
        || Object.keys(value).some((key) => !['rows', 'columns', 'gap', 'placementAnchor', 'rowSeams', 'columnSeams'].includes(key))) return false;
    const { rows, columns, gap, placementAnchor, rowSeams, columnSeams } = value as GridSubdivision;
    return wholeNumber(rows, 1, maxGridSubdivisionCount) && wholeNumber(columns, 1, maxGridSubdivisionCount)
        && wholeNumber(gap, 0, maxGap) && validSeams(rowSeams, rows) && validSeams(columnSeams, columns)
        && (placementAnchor === undefined || validPlacementAnchor(placementAnchor));
}

function validSeams(seams: unknown, count: number): boolean {
    if (seams === undefined) return true;
    if (count < 2 || !Array.isArray(seams) || seams.length !== count - 1) return false;
    let previous = 0;
    for (const seam of seams) {
        if (typeof seam !== 'number' || !(seam > previous && seam < 1)) return false;
        previous = seam;
    }
    return true;
}

function validPlacementAnchor(point: unknown): point is GridPlacementAnchor {
    if (!point || typeof point !== 'object' || Array.isArray(point) || Object.keys(point).length !== 2) return false;
    const { x, y } = point as Partial<GridPlacementAnchor>;
    return typeof x === 'number' && x >= 0 && x <= 1 && typeof y === 'number' && y >= 0 && y <= 1;
}

function subdivisionReference(key: string) {
    const [root, ...descendants] = key.split('/');
    const [list, component, ...rest] = root.split('~');
    const edges = list ? list.split(',') : [];
    if (rest.length || !/^(0|[1-9]\d{0,5})$/.test(component ?? '') || edges.length > 560
        || edges.some((edge, index) => !signedEdgePattern.test(edge) || index > 0 && edges[index - 1] >= edge))
        throw new Error('This file contains an invalid grid area reference.');
    if (descendants.length > maxSavedSubdivisions) throw new Error('This file contains an invalid grid area reference.');
    const levels = descendants.map((cell) => {
        const match = /^([1-9]\d?)x([1-9]\d?):(0|[1-9]\d{0,3})$/.exec(cell);
        const rows = Number(match?.[1]), columns = Number(match?.[2]), index = Number(match?.[3]);
        if (rows > maxGridSubdivisionCount || columns > maxGridSubdivisionCount
            || rows * columns < 2 || !wholeNumber(index, 0, rows * columns - 1))
            throw new Error('This file contains an invalid grid area reference.');
        return { cell, rows, columns };
    });
    return { root, edges, levels };
}

function validSubdivisionAncestors(reference: ReturnType<typeof subdivisionReference>, subdivisions: Record<string, GridSubdivision>): boolean {
    let parentKey = reference.root;
    for (const { cell, rows, columns } of reference.levels) {
        const parent = subdivisions[parentKey];
        if (parent?.rows !== rows || parent.columns !== columns) return false;
        parentKey += '/' + cell;
    }
    return true;
}

export const gridAreaSubdivisionKey = (area: GridArea | undefined) => area?.subdivisionKey;

export function getGridSubdivision(grid: GridSettings, area: GridArea | undefined): GridSubdivision {
    const key = gridAreaSubdivisionKey(area);
    return (key === undefined ? undefined : grid.subdivisions?.[key]) ?? defaultSubdivision;
}

export function maxGridSubdivisionGap(box: GridAreaBox, rows: number, columns: number): number {
    return Math.max(0, Math.min(columns > 1 ? Math.floor((box.width - columns) / (columns - 1)) : maxGap,
        rows > 1 ? Math.floor((box.height - rows) / (rows - 1)) : maxGap));
}

function subdivisionAxes(box: GridAreaBox, subdivision: GridSubdivision) {
    if (!validateSubdivision(subdivision)) return;
    const { rows, columns, gap, rowSeams, columnSeams } = subdivision;
    const width = box.width - (columns - 1) * gap;
    const height = box.height - (rows - 1) * gap;
    if (width < columns || height < rows) return;
    function cuts(length: number, count: number, seams: number[] | undefined): number[] {
        const positions = [0];
        for (let index = 1; index < count; index++) {
            const position = Math.round(seams ? seams[index - 1] * length : index * length / count);
            positions.push(Math.min(length - (count - index), Math.max(positions[index - 1] + 1, position)));
        }
        return [...positions, length];
    }
    return {
        rows: { start: box.y, cuts: cuts(height, rows, rowSeams), length: height },
        columns: { start: box.x, cuts: cuts(width, columns, columnSeams), length: width },
    };
}

/** Give each cell its whole-pixel bounds in reading order, with a uniform gap. */
export function gridSubdivisionCells(box: GridAreaBox, subdivision: GridSubdivision): GridAreaBox[] {
    const axes = subdivisionAxes(box, subdivision);
    if (!axes) return [];
    const { rows, columns, gap } = subdivision;
    const { rows: { cuts: y }, columns: { cuts: x } } = axes;
    return Array.from({ length: rows * columns }, (_, index) => {
        const column = index % columns, row = Math.floor(index / columns);
        return { x: box.x + x[column] + column * gap, y: box.y + y[row] + row * gap,
            width: x[column + 1] - x[column], height: y[row + 1] - y[row] };
    });
}

/** Convert the saved geometry into selectable native-pixel regions. */
export function gridSubdivisionAreas(grid: GridSettings, area: GridArea): GridArea[] {
    const parentKey = area.subdivisionKey;
    if (parentKey === undefined) return [];
    const subdivision = getGridSubdivision(grid, area);
    const { rows, columns } = subdivision;
    if (rows * columns === 1) return [];

    return gridSubdivisionCells(area.box, subdivision).map((box, index) => {
        const { x, y, width, height } = box;
        const subdivisionKey = `${parentKey}/${rows}x${columns}:${index}`;
        return {
            anchor: { x: x + width / 2, y: y + height / 2 },
            path: `M${x} ${y}h${width}v${height}h${-width}Z`,
            bounds: box, box, rectangle: box, coverage: [box],
            pixels: width * height, geometry: area.geometry,
            parentArea: area, subdivisionKey, key: subdivisionKey,
        };
    });
}

/** Each handle tracks the centre of the gap between the adjoining cells. */
export function gridSubdivisionSeams(box: GridAreaBox, subdivision: GridSubdivision, axis: GridSubdivisionAxis): number[] {
    const geometry = subdivisionAxes(box, subdivision)?.[axis];
    return geometry?.cuts.slice(1, -1).map((cut, index) => geometry.start + cut + (index + .5) * subdivision.gap) ?? [];
}

/** Move one seam, or a reflected pair, while preserving the gap and at least one pixel per cell. */
export function moveGridSubdivisionSeam(box: GridAreaBox, subdivision: GridSubdivision,
    axis: GridSubdivisionAxis, index: number, position: number, mirror = false): GridSubdivision {
    const geometry = subdivisionAxes(box, subdivision)?.[axis];
    if (!geometry || !wholeNumber(index, 0, subdivision[axis] - 2) || !Number.isFinite(position)) return subdivision;
    const { start, cuts, length } = geometry;
    const target = Math.round(position - start - (index + .5) * subdivision.gap);
    const cut = index + 1;
    const partner = subdivision[axis] - cut;
    if (mirror && partner !== cut) {
        const left = Math.min(cut, partner), right = Math.max(cut, partner);
        const outward = Math.min(cuts[left] - cuts[left - 1], cuts[right + 1] - cuts[right]) - 1;
        const inward = right === left + 1
            ? Math.floor((cuts[right] - cuts[left] - 1) / 2)
            : Math.min(cuts[left + 1] - cuts[left], cuts[right] - cuts[right - 1]) - 1;
        const direction = cut === left ? -1 : 1;
        const delta = Math.max(-inward, Math.min(outward, (target - cuts[cut]) * direction));
        if (delta === 0) return subdivision;
        cuts[left] -= delta;
        cuts[right] += delta;
    } else {
        const next = Math.min(cuts[cut + 1] - 1, Math.max(cuts[cut - 1] + 1, target));
        if (next === cuts[cut]) return subdivision;
        cuts[cut] = next;
    }
    const custom = cuts.slice(1, -1).map((cut) => cut / length);
    const key = axis === 'rows' ? 'rowSeams' : 'columnSeams';
    const result = { ...subdivision };
    if (cuts.slice(1, -1).every((cut, index) => cut === Math.round((index + 1) * length / subdivision[axis])))
        delete result[key];
    else result[key] = custom;
    return result;
}

/** Keep the other axis and shared gap when changing the number of cells. */
export function resizeGridSubdivision(box: GridAreaBox, subdivision: GridSubdivision,
    change: Partial<Pick<GridSubdivision, 'rows' | 'columns' | 'gap'>>): GridSubdivision {
    const next = { ...subdivision, ...change };
    next.rows = Math.max(1, Math.min(maxGridSubdivisionCount, box.height, next.rows));
    next.columns = Math.max(1, Math.min(maxGridSubdivisionCount, box.width, next.columns));
    next.gap = Math.max(0, Math.min(maxGridSubdivisionGap(box, next.rows, next.columns), next.gap));
    if (next.rows !== subdivision.rows) delete next.rowSeams;
    if (next.columns !== subdivision.columns) delete next.columnSeams;
    return next;
}

function sameSeams(left: number[] | undefined, right: number[] | undefined): boolean {
    return left === right || !!left && !!right && left.length === right.length && left.every((seam, index) => seam === right[index]);
}

export function setGridSubdivision(grid: GridSettings, area: GridArea, subdivision: GridSubdivision): GridSettings {
    const key = gridAreaSubdivisionKey(area);
    if (key === undefined || !validSubdivisionAncestors(subdivisionReference(key), grid.subdivisions ?? {}))
        throw new Error('Select a valid grid area.');
    if (!validateSubdivision(subdivision)) throw new Error('Choose valid whole-pixel rows, columns and gap.');
    const current = getGridSubdivision(grid, area);
    const { rows, columns, gap, rowSeams, columnSeams } = subdivision;
    if (current.rows === rows && current.columns === columns && current.gap === gap
        && sameSeams(current.rowSeams, rowSeams) && sameSeams(current.columnSeams, columnSeams)) return grid;
    const placementAnchor = current.placementAnchor ?? area.placementAnchor;
    return writeGridSubdivision(grid, key, rows === 1 && columns === 1 && !gap && !placementAnchor ? undefined
        : { rows, columns, gap, ...(rowSeams ? { rowSeams } : {}), ...(columnSeams ? { columnSeams } : {}),
            ...(placementAnchor ? { placementAnchor } : {}) });
}

export function rememberGridPlacementAnchor(grid: GridSettings, area: GridArea): GridSettings {
    const key = gridAreaSubdivisionKey(area);
    const current = getGridSubdivision(grid, area);
    if (key === undefined || !area.placementAnchor || current.placementAnchor) return grid;
    return writeGridSubdivision(grid, key, { ...current, placementAnchor: area.placementAnchor });
}

function writeGridSubdivision(grid: GridSettings, key: string, subdivision: GridSubdivision | undefined): GridSettings {
    const { subdivisions, ...settings } = grid;
    const next = { ...subdivisions };
    const previous = next[key];
    if (subdivision) next[key] = subdivision;
    else delete next[key];
    if (previous && (previous.rows !== subdivision?.rows || previous.columns !== subdivision?.columns)) {
        const subtree = key + '/';
        for (const child of Object.keys(next)) if (child.startsWith(subtree)) delete next[child];
    }
    if (Object.keys(next).length > maxSavedSubdivisions) throw new Error('Too many saved subdivisions. Reset another area to 1 × 1 with a 0 px gap.');
    return Object.keys(next).length ? { ...settings, subdivisions: next } : settings;
}

export function validateGridSubdivisions(value: unknown): void {
    if (value === undefined) return;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('This file contains invalid grid subdivisions.');
    const entries = Object.entries(value);
    if (entries.length > maxSavedSubdivisions) throw new Error('This file contains too many grid subdivisions.');
    for (const [, subdivision] of entries) {
        if (!validateSubdivision(subdivision)) throw new Error('This file contains invalid grid subdivisions.');
    }
    for (const [key] of entries) {
        if (!validSubdivisionAncestors(subdivisionReference(key), value as Record<string, GridSubdivision>))
            throw new Error('This file contains an invalid grid area reference.');
    }
}

/** Keeping the same guide IDs lets resize and movement preserve subdivision settings. */
export function pruneGridSubdivisions(size: number, inset: number, grid: GridSettings): GridSettings {
    const { subdivisions } = grid;
    if (!subdivisions) return grid;
    const guides = new Set(gridAreaBoundaries(size, inset, { ...grid, visible: true })
        .flatMap((edge) => [signedGridBoundaryId(edge, false), signedGridBoundaryId(edge, true)]));
    const entries = Object.entries(subdivisions);
    const retained = entries.filter(([key]) => {
        const reference = subdivisionReference(key);
        return reference.edges.every((edge) => guides.has(edge)) && validSubdivisionAncestors(reference, subdivisions);
    });
    if (retained.length === entries.length) return grid;
    if (retained.length) return { ...grid, subdivisions: Object.fromEntries(retained) };
    const settings = { ...grid };
    delete settings.subdivisions;
    return settings;
}

/** Re-select the region on its old side of each surviving guide after an edit. */
export function refreshGridArea(size: number, inset: number, grid: GridSettings, area: GridArea): GridArea | undefined {
    if (!area.geometry || !area.subdivisionKey) return;
    if (area.parentArea) {
        const previous = area.parentArea;
        const members = previous.members ?? [previous];
        const refreshed = refreshGridAreaSelection(size, inset, grid, members, previous);
        if (!refreshed) return;
        const parent = refreshed.length === members.length && refreshed.every((member, index) => member === members[index])
            ? previous : mergeGridAreas(size, inset, refreshed).area;
        if (!parent || parent.subdivisionKey !== previous.subdivisionKey) return;
        const cell = gridSubdivisionAreas(grid, parent).find((item) => item.subdivisionKey === area.subdivisionKey);
        if (cell && parent === previous && cell.box.x === area.box.x && cell.box.y === area.box.y
            && cell.box.width === area.box.width && cell.box.height === area.box.height) return area;
        return cell;
    }
    const boundaries = gridAreaBoundaries(size, inset, grid);
    const preferred = grid.subdivisions?.[area.subdivisionKey]?.placementAnchor;
    if (area.geometry.size === size && area.geometry.inset === inset && area.geometry.signature === gridAreaSignature(boundaries)
        && (!preferred || area.placementAnchor?.x === preferred.x && area.placementAnchor.y === preferred.y)) return area;
    const byId = new Map(boundaries.flatMap((boundary) =>
        [false, true].map((positive) => [signedGridBoundaryId(boundary, positive), boundary] as const)));
    const keyEdges = subdivisionReference(area.subdivisionKey).edges;
    const edges = keyEdges.flatMap((edge) => {
        const boundary = byId.get(edge);
        return boundary ? [{ boundary, sign: edge.endsWith('+') ? 1 : -1 }] : [];
    });
    if (edges.length !== keyEdges.length) return;
    const centre = size / 2, radius = centre - inset;
    const oldRadius = area.geometry.size / 2 - area.geometry.inset;
    const scale = radius / oldRadius;
    const anchor = { x: centre + (area.anchor.x - area.geometry.size / 2) * scale,
        y: centre + (area.anchor.y - area.geometry.size / 2) * scale };
    const interior = (x: number, y: number) => (x - centre) ** 2 + (y - centre) ** 2 < radius ** 2
        && edges.every(({ boundary, sign }) => gridBoundaryDistance(boundary, centre, radius, x, y) * sign > 1e-8);
    const reselect = (point: GridArea['anchor']) => {
        const selected = selectGridArea(size, inset, grid, point);
        if (selected?.subdivisionKey === area.subdivisionKey) return selected;
    };
    if (interior(anchor.x, anchor.y)) return reselect(anchor);

    let nearest = Infinity, point: GridArea['anchor'] | undefined;
    for (let y = inset + .5; y < size - inset; y++) {
        const separationY = (y - anchor.y) ** 2;
        if (separationY >= nearest) continue;
        for (let x = inset + .5; x < size - inset; x++) {
            const separation = (x - anchor.x) ** 2 + separationY;
            if (separation >= nearest || !interior(x, y)) continue;
            nearest = separation;
            point = { x, y };
        }
    }
    return point && reselect(point);
}

/** Find the current straight cells enclosed by the original rectangle's outer faces. */
function restoreGridRectangle(size: number, inset: number, grid: GridSettings, previous: GridArea): GridArea[] | undefined {
    if (!(previous.rectangle ?? previous.straightBounds) || !previous.straightEdges) return;
    const boundaries = gridAreaBoundaries(size, inset, grid);
    const centre = size / 2, radius = centre - inset, epsilon = 1e-8;
    const straight = boundaries.filter((edge) => edge.axis !== 'rings' && (!edge.curved || Math.abs(edge.offset) <= epsilon));
    const outer = previous.straightEdges.map((id, side) => {
        if (id === undefined) return side % 2 ? size : 0;
        const edge = straight.find((candidate) => signedGridBoundaryId(candidate, side % 2 === 0) === id);
        return edge ? centre + edge.offset : NaN;
    });
    const [left, right, top, bottom] = outer;
    if (!(left < right && top < bottom)) return;

    const intervals = (start: number, end: number, axis: 'rows' | 'columns') => {
        const cuts = straight.filter((edge) => edge.axis === axis).map((edge) => centre + edge.offset)
            .filter((cut) => cut > start + epsilon && cut < end - epsilon);
        const positions = [start, ...new Set(cuts.sort((a, b) => a - b)), end];
        return positions.slice(1).map((position, index) => [positions[index], position] as const);
    };
    const columns = intervals(left, right, 'columns');
    const cells: GridArea[] = [];
    for (const [y, endY] of intervals(top, bottom, 'rows')) {
        for (const [x, endX] of columns) {
            // Sample inside each cell near the face centre, including cells clipped by the circle.
            const point = {
                x: Math.min(endX - epsilon, Math.max(x + epsilon, centre)),
                y: Math.min(endY - epsilon, Math.max(y + epsilon, centre)),
            };
            if ((point.x - centre) ** 2 + (point.y - centre) ** 2 >= radius ** 2) continue;
            const cell = selectGridArea(size, inset, grid, point);
            if (!cell) return;
            cells.push(cell);
        }
    }
    const combined = mergeGridAreas(size, inset, cells).area;
    if (combined?.subdivisionKey === previous.subdivisionKey) return cells;
}

/** Follow the outer region when guides introduce or remove internal seams. */
export function refreshGridAreaSelection(size: number, inset: number, grid: GridSettings, areas: readonly GridArea[],
    previousArea?: GridArea,
): GridArea[] | undefined {
    if (!areas.length) return;
    const refreshed = areas.map((area) => refreshGridArea(size, inset, grid, area));
    if (refreshed.every((area, index) => area === areas[index])) return [...areas];
    const geometry = areas[0].geometry;
    const previous = previousArea ?? (geometry && mergeGridAreas(geometry.size, geometry.inset, areas).area);
    if (!previous?.subdivisionKey) return refreshed.every((area): area is GridArea => !!area) ? refreshed : undefined;
    if (refreshed.every((area): area is GridArea => !!area)
        && mergeGridAreas(size, inset, refreshed).area?.subdivisionKey === previous.subdivisionKey) return refreshed;
    const combined = areas.length > 1 ? refreshGridArea(size, inset, grid, previous) : refreshed[0];
    return combined ? [combined] : restoreGridRectangle(size, inset, grid, previous);
}
