import { gridBoundaryKey, type GridArea, type GridAreaBox } from './grid-area.ts';

const epsilon = 1e-8;
const identity = (area: GridArea) => area.key ?? area.path;

/** Shift/Command/Ctrl-click toggles cells; a plain click replaces the collection. */
export function toggleGridArea(areas: readonly GridArea[], area: GridArea, additive: boolean): GridArea[] {
    if (!additive) return [area];
    const key = identity(area);
    return areas.some((item) => identity(item) === key)
        ? areas.filter((item) => identity(item) !== key) : [...areas, area];
}

/** Draw the perimeter of disjoint cell boxes, cancelling coincident edges. */
export function gridBoxOutline(boxes: readonly GridAreaBox[]): string {
    const horizontal = new Map<number, Map<number, number>>();
    const vertical = new Map<number, Map<number, number>>();

    function addEdge(lines: typeof horizontal, line: number, start: number, end: number, direction: number) {
        const events = lines.get(line) ?? new Map<number, number>();
        events.set(start, (events.get(start) ?? 0) + direction);
        events.set(end, (events.get(end) ?? 0) - direction);
        lines.set(line, events);
    }

    for (const { x, y, width, height } of boxes) {
        addEdge(horizontal, y, x, x + width, 1);
        addEdge(horizontal, y + height, x, x + width, -1);
        addEdge(vertical, x, y, y + height, 1);
        addEdge(vertical, x + width, y, y + height, -1);
    }

    const paths: string[] = [];
    for (const [axis, lines] of [['horizontal', horizontal], ['vertical', vertical]] as const) {
        for (const [line, events] of [...lines].sort(([a], [b]) => a - b)) {
            let balance = 0, start = 0;
            for (const [position, delta] of [...events].sort(([a], [b]) => a - b)) {
                const previous = balance;
                balance += delta;
                if (!previous && balance) start = position;
                if (previous && !balance) {
                    paths.push(axis === 'horizontal' ? `M${start} ${line}H${position}` : `M${line} ${start}V${position}`);
                }
            }
        }
    }
    return paths.join(' ');
}

export interface GridAreaMerge { area?: GridArea; error?: string }

/** Fit a whole-pixel box in the intersection of a straight rectangle and the content circle. */
function fitClippedRectangle(rectangle: GridAreaBox, centre: number, radius: number): GridAreaBox | undefined {
    const left = Math.ceil(rectangle.x - epsilon), right = Math.floor(rectangle.x + rectangle.width + epsilon);
    const top = Math.ceil(Math.max(rectangle.y, centre - radius) - epsilon);
    const bottom = Math.floor(Math.min(rectangle.y + rectangle.height, centre + radius) + epsilon);
    const radiusSquared = radius ** 2 + epsilon;
    if (rectangle.x <= centre - radius && rectangle.y <= centre - radius
        && rectangle.x + rectangle.width >= centre + radius && rectangle.y + rectangle.height >= centre + radius) {
        // A full-circle selection has a centred square placement box.
        const half = Math.sqrt(radiusSquared / 2);
        const start = Math.ceil(centre - half);
        const side = Math.floor(centre + half) - start;
        return side > 0 ? { x: start, y: start, width: side, height: side } : undefined;
    }
    const targetX = rectangle.x + rectangle.width / 2, targetY = rectangle.y + rectangle.height / 2;
    let best: GridAreaBox | undefined;
    let bestArea = 0, bestDistance = Infinity;

    for (let y = top; y < bottom; y++) {
        for (let end = y + 1; end <= bottom; end++) {
            // The row edge farthest from the centre determines the narrowest chord.
            const farY = Math.max(Math.abs(y - centre), Math.abs(end - centre));
            const halfChord = Math.sqrt(Math.max(0, radiusSquared - farY ** 2));
            const x = Math.max(left, Math.ceil(centre - halfChord));
            const width = Math.min(right, Math.floor(centre + halfChord)) - x;
            if (width <= 0) continue;
            const height = end - y;
            const area = width * height;
            const distance = (x + width / 2 - targetX) ** 2 + (y + height / 2 - targetY) ** 2;
            if (area > bestArea || area === bestArea && distance < bestDistance) {
                best = { x, y, width, height };
                bestArea = area;
                bestDistance = distance;
            }
        }
    }
    return best;
}

/** Combine gap-free straight cells, clipping the placement box to the content circle. */
export function mergeGridAreas(size: number, inset: number, areas: readonly GridArea[]): GridAreaMerge {
    const unique = [...new Map(areas.map((area) => [identity(area), area])).values()];
    if (!unique.length) return {};
    if (!Number.isInteger(size) || size < 1 || size > 1024 || !Number.isFinite(inset) || inset < 0 || inset >= size / 2)
        return { error: 'Choose a valid watch boundary before selecting areas.' };
    const first = unique[0].geometry;
    if (unique.length === 1) return first && (first.size !== size || first.inset !== inset)
        ? { error: 'The grid changed. Select the areas again.' } : { area: unique[0] };
    if (!first || first.size !== size || first.inset !== inset || unique.some((area) => !area.geometry
        || area.geometry.size !== size || area.geometry.inset !== inset || area.geometry.signature !== first.signature))
        return { error: 'The grid changed. Select the areas again.' };
    const rectangles = unique.flatMap((area) => area.rectangle ?? area.straightBounds ?? []);
    if (rectangles.length !== unique.length)
        return { error: 'Choose areas with straight outer edges that form one rectangle.' };
    const left = Math.min(...rectangles.map((box) => box.x));
    const top = Math.min(...rectangles.map((box) => box.y));
    const right = Math.max(...rectangles.map((box) => box.x + box.width));
    const bottom = Math.max(...rectangles.map((box) => box.y + box.height));
    const coordinates = [...new Set(rectangles.flatMap((box) => [box.x, box.x + box.width]))].sort((a, b) => a - b);
    // Sweep every open vertical strip. Complete interval coverage proves there is
    // no missing cell, thin gap, diagonal-only contact or hole hidden by pixels.
    for (let index = 1; index < coordinates.length; index++) {
        if (coordinates[index] - coordinates[index - 1] <= epsilon) continue;
        const middle = (coordinates[index] + coordinates[index - 1]) / 2;
        const intervals = rectangles.filter((box) => box.x < middle && box.x + box.width > middle)
            .map((box) => [box.y, box.y + box.height] as const).sort((a, b) => a[0] - b[0]);
        let covered = top;
        for (const [start, end] of intervals) {
            if (start > covered + epsilon) break;
            covered = Math.max(covered, end);
        }
        if (covered < bottom - epsilon)
            return { error: 'Select connected areas that fill one rectangle, without gaps.' };
    }
    const centre = size / 2, radius = centre - inset;
    const clipped = [left, right].some((x) => [top, bottom].some((y) =>
        (x - centre) ** 2 + (y - centre) ** 2 > radius ** 2 + epsilon));
    const rectangle = { x: left, y: top, width: right - left, height: bottom - top };
    const key = `${first.signature}:merged:${unique.map(identity).sort().join('|')}`;
    const outerEdges = [left, right, top, bottom].map((coordinate, side) => {
        const axis = side < 2 ? 'x' : 'y';
        const span = side < 2 ? 'width' : 'height';
        return unique.find((area) => {
            const bounds = (area.rectangle ?? area.straightBounds)!;
            return Math.abs(bounds[axis] + (side % 2 ? bounds[span] : 0) - coordinate) <= epsilon
                && area.straightEdges?.[side] !== undefined;
        })?.straightEdges?.[side];
    });
    const subdivisionKey = unique.every((area) => area.straightEdges) ? gridBoundaryKey(outerEdges) : undefined;
    if (clipped) {
        const box = fitClippedRectangle(rectangle, centre, radius);
        if (!box) return { error: 'Choose areas with room for a whole-pixel rectangle.' };
        const selectionLeft = Math.min(...unique.map((area) => area.bounds.x));
        const selectionTop = Math.min(...unique.map((area) => area.bounds.y));
        const selectionRight = Math.max(...unique.map((area) => area.bounds.x + area.bounds.width));
        const selectionBottom = Math.max(...unique.map((area) => area.bounds.y + area.bounds.height));
        return { area: {
            anchor: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
            path: unique.map((area) => area.path).join(' '),
            bounds: { x: selectionLeft, y: selectionTop, width: selectionRight - selectionLeft, height: selectionBottom - selectionTop },
            pixels: unique.reduce((total, area) => total + area.pixels, 0),
            straightBounds: rectangle, box, geometry: first, key, subdivisionKey, straightEdges: outerEdges, members: unique,
        } };
    }
    const box: GridAreaBox = { x: Math.ceil(left - epsilon), y: Math.ceil(top - epsilon),
        width: Math.floor(right + epsilon) - Math.ceil(left - epsilon),
        height: Math.floor(bottom + epsilon) - Math.ceil(top - epsilon) };
    if (box.width < 1 || box.height < 1) return { error: 'Choose areas with room for a whole-pixel rectangle.' };
    const path = `M${left} ${top}h${rectangle.width}v${rectangle.height}h${-rectangle.width}Z`;
    return { area: { anchor: { x: (left + right) / 2, y: (top + bottom) / 2 }, path, rectangle, box,
        bounds: { x: Math.floor(left), y: Math.floor(top), width: Math.ceil(right) - Math.floor(left), height: Math.ceil(bottom) - Math.floor(top) },
        pixels: (Math.ceil(right - .5) - Math.ceil(left - .5)) * (Math.ceil(bottom - .5) - Math.ceil(top - .5)),
        geometry: first, key, subdivisionKey, straightEdges: outerEdges, members: unique } };
}
