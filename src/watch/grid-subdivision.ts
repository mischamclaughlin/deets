import { gridAreaBoundaries, gridAreaSignature, gridBoundaryDistance, selectGridArea, signedGridBoundaryId, type GridArea, type GridAreaBox } from './grid-area.ts';
import { mergeGridAreas } from './grid-area-selection.ts';
import type { GridSettings } from './grid.ts';

export interface GridSubdivision { rows: number; columns: number; gap: number }

export const maxGridSubdivisionCount = 40;
const maxSavedSubdivisions = 256;
const maxGap = 1024;
const defaultSubdivision: GridSubdivision = { rows: 1, columns: 1, gap: 0 };
const signedEdgePattern = /^(rows|columns|rings)-[1-9]\d*(?:-mirror)*:(near|far)[+-]$/;
const wholeNumber = (value: unknown, minimum: number, maximum: number) =>
    typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum;

function validateSubdivision(value: unknown): value is GridSubdivision {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3) return false;
    const { rows, columns, gap } = value as Partial<GridSubdivision>;
    return wholeNumber(rows, 1, maxGridSubdivisionCount) && wholeNumber(columns, 1, maxGridSubdivisionCount)
        && wholeNumber(gap, 0, maxGap);
}

function signedEdges(key: string): string[] {
    const [list, component, ...rest] = key.split('~');
    const edges = list ? list.split(',') : [];
    if (rest.length || !/^(0|[1-9]\d{0,5})$/.test(component ?? '') || edges.length > 560
        || edges.some((edge, index) => !signedEdgePattern.test(edge) || index > 0 && edges[index - 1] >= edge))
        throw new Error('This file contains an invalid grid area reference.');
    return edges;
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

/** Give each cell its fair share of the remaining whole pixels, in reading order. */
export function gridSubdivisionCells(box: GridAreaBox, subdivision: GridSubdivision): GridAreaBox[] {
    if (!validateSubdivision(subdivision)) return [];
    const { rows, columns, gap } = subdivision;
    const width = box.width - (columns - 1) * gap;
    const height = box.height - (rows - 1) * gap;
    if (width < columns || height < rows) return [];
    return Array.from({ length: rows * columns }, (_, index) => {
        const column = index % columns, row = Math.floor(index / columns);
        const left = Math.round(column * width / columns), top = Math.round(row * height / rows);
        return { x: box.x + left + column * gap, y: box.y + top + row * gap,
            width: Math.round((column + 1) * width / columns) - left,
            height: Math.round((row + 1) * height / rows) - top };
    });
}

export function setGridSubdivision(grid: GridSettings, area: GridArea, subdivision: GridSubdivision): GridSettings {
    const key = gridAreaSubdivisionKey(area);
    if (key === undefined) throw new Error('Select a valid grid area.');
    if (!validateSubdivision(subdivision)) throw new Error('Choose valid whole-pixel rows, columns and gap.');
    const current = getGridSubdivision(grid, area);
    if (current.rows === subdivision.rows && current.columns === subdivision.columns && current.gap === subdivision.gap) return grid;
    const { subdivisions, ...settings } = grid;
    const next = { ...subdivisions };
    const { rows, columns, gap } = subdivision;
    if (rows === 1 && columns === 1 && !gap) delete next[key];
    else next[key] = { rows, columns, gap };
    if (Object.keys(next).length > maxSavedSubdivisions) throw new Error('Too many saved subdivisions. Reset another area to 1 × 1 with a 0 px gap.');
    return Object.keys(next).length ? { ...settings, subdivisions: next } : settings;
}

export function validateGridSubdivisions(value: unknown): void {
    if (value === undefined) return;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('This file contains invalid grid subdivisions.');
    const entries = Object.entries(value);
    if (entries.length > maxSavedSubdivisions) throw new Error('This file contains too many grid subdivisions.');
    for (const [key, subdivision] of entries) {
        signedEdges(key);
        if (!validateSubdivision(subdivision)) throw new Error('This file contains invalid grid subdivisions.');
    }
}

/** Keeping the same guide IDs lets resize and movement preserve subdivision settings. */
export function pruneGridSubdivisions(size: number, inset: number, grid: GridSettings): GridSettings {
    if (!grid.subdivisions) return grid;
    const guides = new Set(gridAreaBoundaries(size, inset, { ...grid, visible: true })
        .flatMap((edge) => [signedGridBoundaryId(edge, false), signedGridBoundaryId(edge, true)]));
    const entries = Object.entries(grid.subdivisions);
    const retained = entries.filter(([key]) => signedEdges(key).every((edge) => guides.has(edge)));
    if (retained.length === entries.length) return grid;
    if (retained.length) return { ...grid, subdivisions: Object.fromEntries(retained) };
    const settings = { ...grid };
    delete settings.subdivisions;
    return settings;
}

/** Re-select the region on its old side of each surviving guide after an edit. */
export function refreshGridArea(size: number, inset: number, grid: GridSettings, area: GridArea): GridArea | undefined {
    if (!grid.visible || !area.geometry || !area.subdivisionKey) return;
    const boundaries = gridAreaBoundaries(size, inset, grid);
    if (area.geometry.size === size && area.geometry.inset === inset && area.geometry.signature === gridAreaSignature(boundaries)) return area;
    const byId = new Map(boundaries.flatMap((boundary) =>
        [false, true].map((positive) => [signedGridBoundaryId(boundary, positive), boundary] as const)));
    const keyEdges = signedEdges(area.subdivisionKey);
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
    if (interior(anchor.x, anchor.y)) return selectGridArea(size, inset, grid, anchor);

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
    return point && selectGridArea(size, inset, grid, point);
}

/** If an internal seam disappears, keep the combined selection as the new single cell. */
export function refreshGridAreaSelection(size: number, inset: number, grid: GridSettings, areas: readonly GridArea[],
    previousArea?: GridArea): GridArea[] | undefined {
    if (!areas.length) return;
    const refreshed = areas.map((area) => refreshGridArea(size, inset, grid, area));
    if (refreshed.every((area): area is GridArea => !!area)) return refreshed;
    const geometry = areas[0].geometry;
    if (areas.length < 2 || !geometry) return;
    const previous = previousArea ?? mergeGridAreas(geometry.size, geometry.inset, areas).area;
    const combined = previous && refreshGridArea(size, inset, grid, previous);
    if (combined && gridAreaSubdivisionKey(combined) === gridAreaSubdivisionKey(previous)) return [combined];
}
