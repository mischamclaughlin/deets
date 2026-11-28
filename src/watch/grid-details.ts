import { editGridLine, gridLineCoordinateBounds, gridLineGap, gridLines, gridLineValues, type GridLine, type GridSettings } from './grid.ts';

export function guidePosition(size: number, inset: number, grid: GridSettings, line: GridLine) {
    const centre = size / 2;
    const curved = line.axis === 'rows' ? grid.curvedRows : line.axis === 'columns' ? grid.curvedColumns : false;
    const offset = line.value * (centre - inset);
    return {
        id: line.id,
        axis: line.axis,
        curved,
        label: line.axis === 'rings' ? 'Ring' : `${curved ? 'Curved ' : ''}${line.axis === 'rows' ? 'horizontal' : 'vertical'}`,
        offset,
        coordinate: line.axis === 'rings' ? offset : centre + offset,
    };
}

/** Coordinates are native pixels; curved-guide coordinates describe their centre crossing. */
export function gridLineDetails(size: number, inset: number, grid: GridSettings, ids: readonly string[]) {
    const centre = size / 2;
    const radius = centre - inset;
    return gridLines(size, inset, grid).filter((line) => ids.includes(line.id)).map((line) => ({
        ...guidePosition(size, inset, grid, line),
        coordinateBounds: gridLineCoordinateBounds(size, inset, grid, line),
        edges: gridLineValues(size, inset, grid, line).map((value) => value * radius + (line.axis === 'rings' ? 0 : centre)),
        width: gridLineGap(size, inset, grid, line.id),
    }));
}

/** Move the logical centre using the inspector's native coordinate or ring radius. */
export function editGridLineCoordinate(size: number, inset: number, grid: GridSettings,
    line: Pick<GridLine, 'id' | 'axis'>, coordinate: number): GridSettings {
    const centre = size / 2;
    const origin = line.axis === 'rings' ? 0 : centre;
    return editGridLine(size, inset, grid, line.id, (coordinate - origin) / (centre - inset));
}

/** Duplicate guide geometry, optionally reflecting rows and columns across the watch centre. */
export function copyGridLines(size: number, inset: number, grid: GridSettings, ids: readonly string[], mirror = false): {
    grid: GridSettings; ids: string[];
} {
    // Rings are already symmetric about the centre and have no distinct reflection.
    const selected = gridLines(size, inset, grid).filter((line) => ids.includes(line.id) && (!mirror || line.axis !== 'rings'));
    if (!selected.length) return { grid, ids: [] };
    const edits = { ...grid.edits }, gaps = { ...grid.gaps }, gapMirrors = { ...grid.gapMirrors };
    const occupied = new Set([...Object.keys(edits), ...Object.keys(gaps), ...Object.keys(gapMirrors)]);
    // Ring indices 1–24 are reserved for the generated ring controls.
    for (let index = 1; index <= 24; index++) occupied.add(`rings-${index}`);
    const copiedIds: string[] = [];
    for (const line of selected) {
        let index = 1;
        while (occupied.has(`${line.axis}-${index}`)) index++;
        const id = `${line.axis}-${index}`;
        occupied.add(id);
        copiedIds.push(id);
        edits[id] = (mirror ? -line.value : line.value) || 0;
        const width = gridLineGap(size, inset, grid, line.id);
        if (width) gaps[id] = width;
        if (grid.gapMirrors?.[line.id]) gapMirrors[id] = true;
    }
    if ([edits, gaps, gapMirrors].some((entries) => Object.keys(entries).length > 256))
        throw new RangeError('There is no room for more grid lines. Delete unused lines first.');
    return { grid: { ...grid, edits, gaps: Object.keys(gaps).length ? gaps : undefined,
        gapMirrors: Object.keys(gapMirrors).length ? gapMirrors : undefined }, ids: copiedIds };
}
