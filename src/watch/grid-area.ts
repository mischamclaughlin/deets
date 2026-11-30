import { gridLines, gridLineValues, type GridSettings } from './grid.ts';

export interface GridAreaBox { x: number; y: number; width: number; height: number }
export interface GridPlacementAnchor { x: number; y: number }
export interface GridArea {
    anchor: { x: number; y: number };
    /** Browser-only coverage of the connected native-pixel region. */
    path: string;
    /** Native pixel coverage for artwork created from this selection. */
    coverage?: readonly GridAreaBox[];
    bounds: GridAreaBox;
    /** Whole-pixel placement rectangle contained by every continuous boundary. */
    box: GridAreaBox;
    pixels: number;
    /** Exact continuous cell bounds, present only when all outer edges are straight. */
    rectangle?: GridAreaBox;
    /** A straight-sided cell's bounds before clipping to the content circle. */
    straightBounds?: GridAreaBox;
    /** Browser-only provenance and identity, independent of the click anchor. */
    geometry?: { size: number; inset: number; signature: string };
    /** The enclosing selection for a cell created by subdividing an area. */
    parentArea?: GridArea;
    /** The constituent guide areas when this selection combines a rectangle. */
    members?: readonly GridArea[];
    /** Logical guide edges and nested cell indices, independent of the click point. */
    subdivisionKey?: string;
    /** Preferred box centre in watch-relative coordinates from 0 to 1. */
    placementAnchor?: GridPlacementAnchor;
    /** Outermost straight guide edges in left, right, top, bottom order. */
    straightEdges?: readonly (string | undefined)[];
    key?: string;
}
interface Boundary { id: string; axis: 'rows' | 'columns' | 'rings'; offset: number; curved: boolean }
const epsilon = 1e-8;

export function gridAreaBoundaries(size: number, inset: number, grid: GridSettings) {
    const radius = size / 2 - inset;
    return gridLines(size, inset, grid).flatMap((line) => {
        const values = gridLineValues(size, inset, grid, line);
        return values.map((value, index): Boundary => ({
            id: `${line.id}:${values.length === 1 ? 'centre' : index === 0 ? 'near' : 'far'}`,
            axis: line.axis, offset: value * radius,
            curved: line.axis === 'rows' ? grid.curvedRows : line.axis === 'columns' && grid.curvedColumns,
        }));
    });
}

export function gridBoundaryDistance(boundary: Boundary, centre: number, radius: number, x: number, y: number): number {
    if (boundary.axis === 'rings') return (x - centre) ** 2 + (y - centre) ** 2 - boundary.offset ** 2;
    const vertical = boundary.axis === 'columns';
    const cross = vertical ? y : x;
    const offset = boundary.curved ? boundary.offset * Math.sqrt(Math.max(0, 1 - ((cross - centre) / radius) ** 2)) : boundary.offset;
    return (vertical ? x : y) - centre - offset;
}

export const gridAreaSignature = (boundaries: readonly Boundary[]) =>
    JSON.stringify(boundaries.map(({ id, axis, offset, curved }) => [id, axis, offset, curved]));

/** A collapsed guide retains its two outside faces, with no interior faces. */
export function signedGridBoundaryId({ id }: Boundary, positive: boolean): string {
    const edge = id.endsWith(':centre') ? `${id.slice(0, -6)}${positive ? 'far' : 'near'}` : id;
    return `${edge}${positive ? '+' : '-'}`;
}

export const gridBoundaryKey = (edges: readonly (string | undefined)[], component = 0) =>
    `${[...new Set(edges.flatMap((edge) => edge ?? []))].sort().join(',')}~${component}`;

/** Select an enclosed guide region without deriving geometry from rendered SVG. */
export function selectGridArea(size: number, inset: number, grid: GridSettings,
    point: { x: number; y: number }): GridArea | undefined {
    if (!Number.isInteger(size) || size < 1 || size > 1024 || !Number.isFinite(inset) || inset < 0 || inset >= size / 2 ||
        !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    const centre = size / 2, radius = centre - inset;
    const radiusSquared = radius * radius;
    if ((point.x - centre) ** 2 + (point.y - centre) ** 2 > radiusSquared + epsilon) return;
    let guides: Boundary[];
    try {
        guides = gridAreaBoundaries(size, inset, grid);
    } catch { return; }

    function curve(offset: number, cross: number) {
        return centre + offset * Math.sqrt(Math.max(0, 1 - ((cross - centre) / radius) ** 2));
    }
    const distance = (boundary: Boundary, x: number, y: number) => gridBoundaryDistance(boundary, centre, radius, x, y);
    const signature = gridAreaSignature(guides);
    const boundaries = guides.map((guide) => ({ ...guide, positive: distance(guide, point.x, point.y) >= 0 }));
    type SignedBoundary = typeof boundaries[number];
    const edgeKey = (boundary: SignedBoundary) => signedGridBoundaryId(boundary, boundary.positive);
    const insideCircle = (x: number, y: number) => (x - centre) ** 2 + (y - centre) ** 2 <= radiusSquared + epsilon;
    const insideEdge = (boundary: SignedBoundary, x: number, y: number) =>
        distance(boundary, x, y) * (boundary.positive ? 1 : -1) >= -epsilon;

    function matches(x: number, y: number) {
        return insideCircle(x, y) && boundaries.every((boundary) => insideEdge(boundary, x, y));
    }
    // Straight boundaries supply a candidate continuous rectangle. Curved and
    // circular constraints may be redundant, but must not trim any of its interior.
    let rectangleLeft = 0, rectangleRight = size, rectangleTop = 0, rectangleBottom = size;
    const straightEdges: (string | undefined)[] = Array(4).fill(undefined);
    for (const boundary of boundaries) {
        if (boundary.axis === 'rings' || boundary.curved && Math.abs(boundary.offset) > epsilon) continue;
        const coordinate = centre + boundary.offset;
        if (boundary.axis === 'columns') {
            if (boundary.positive && coordinate > rectangleLeft) {
                rectangleLeft = coordinate; straightEdges[0] = edgeKey(boundary);
            } else if (!boundary.positive && coordinate < rectangleRight) {
                rectangleRight = coordinate; straightEdges[1] = edgeKey(boundary);
            }
        } else {
            if (boundary.positive && coordinate > rectangleTop) {
                rectangleTop = coordinate; straightEdges[2] = edgeKey(boundary);
            } else if (!boundary.positive && coordinate < rectangleBottom) {
                rectangleBottom = coordinate; straightEdges[3] = edgeKey(boundary);
            }
        }
    }
    const candidateRectangle = { x: rectangleLeft, y: rectangleTop,
        width: rectangleRight - rectangleLeft, height: rectangleBottom - rectangleTop };
    // Classify using the actual pointer first. A fractional guide can pass between
    // that point and the centre of its pixel, so consider adjacent pixel centres.
    let start = -1, closest = Infinity;
    for (let y = Math.max(0, Math.floor(point.y) - 1); y <= Math.min(size - 1, Math.floor(point.y) + 1); y++) {
        for (let x = Math.max(0, Math.floor(point.x) - 1); x <= Math.min(size - 1, Math.floor(point.x) + 1); x++) {
            const separation = (x + .5 - point.x) ** 2 + (y + .5 - point.y) ** 2;
            if (separation < closest && matches(x + .5, y + .5)) { start = y * size + x; closest = separation; }
        }
    }
    if (start < 0) return;
    const visited = new Uint8Array(size * size);
    const queue = new Int32Array(size * size);
    let head = 0, tail = 1;
    queue[0] = start;
    visited[start] = 1;
    const supportingEdges = new Set<SignedBoundary>();
    let left = size, right = 0, top = size, bottom = 0;
    while (head < tail) {
        const index = queue[head++];
        const x = index % size, y = Math.floor(index / size);
        left = Math.min(left, x); right = Math.max(right, x + 1);
        top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
        for (const neighbour of [x > 0 ? index - 1 : -1, x + 1 < size ? index + 1 : -1,
            y > 0 ? index - size : -1, y + 1 < size ? index + size : -1]) {
            if (neighbour < 0 || visited[neighbour] === 1) continue;
            const nx = neighbour % size + .5, ny = Math.floor(neighbour / size) + .5;
            if (!visited[neighbour] && matches(nx, ny)) {
                visited[neighbour] = 1;
                queue[tail++] = neighbour;
            } else {
                visited[neighbour] = 2;
                if (!insideCircle(nx, ny)) continue;
                // At a crossing, only the guide first encountered from the interior supports this edge.
                let closestEdge: SignedBoundary | undefined;
                let fraction = Infinity;
                for (const boundary of boundaries) {
                    if (insideEdge(boundary, nx, ny)) continue;
                    const from = distance(boundary, x + .5, y + .5);
                    const to = distance(boundary, nx, ny);
                    const crossing = from / (from - to);
                    if (crossing < fraction - epsilon) { closestEdge = boundary; fraction = crossing; }
                }
                if (closestEdge) supportingEdges.add(closestEdge);
            }
        }
    }

    function safeRectangle(x: number, y: number, width: number, height: number) {
        const farX = Math.max(Math.abs(x - centre), Math.abs(x + width - centre));
        const farY = Math.max(Math.abs(y - centre), Math.abs(y + height - centre));
        if (farX * farX + farY * farY > radiusSquared + epsilon) return false;
        for (const boundary of boundaries) {
            let low: number, high: number;
            if (boundary.axis === 'rings') {
                const nearX = Math.max(x - centre, centre - x - width, 0);
                const nearY = Math.max(y - centre, centre - y - height, 0);
                low = nearX * nearX + nearY * nearY - boundary.offset ** 2;
                high = farX * farX + farY * farY - boundary.offset ** 2;
            } else {
                const vertical = boundary.axis === 'columns';
                const cross = vertical ? y : x;
                const coordinate = vertical ? x : y;
                const crossSpan = vertical ? height : width;
                const span = vertical ? width : height;
                let minimum = centre + boundary.offset, maximum = minimum;
                if (boundary.curved) {
                    const a = curve(boundary.offset, cross), b = curve(boundary.offset, cross + crossSpan);
                    minimum = Math.min(a, b); maximum = Math.max(a, b);
                    if (cross <= centre && cross + crossSpan >= centre) {
                        minimum = Math.min(minimum, centre + boundary.offset);
                        maximum = Math.max(maximum, centre + boundary.offset);
                    }
                }
                low = coordinate - maximum; high = coordinate + span - minimum;
            }
            if (boundary.positive ? low < -epsilon : high > epsilon) return false;
        }
        return true;
    }

    const rectangle = candidateRectangle.width > 0 && candidateRectangle.height > 0
        && safeRectangle(candidateRectangle.x, candidateRectangle.y, candidateRectangle.width, candidateRectangle.height)
        ? candidateRectangle : undefined;
    const edges = [...supportingEdges];
    const canDisconnect = edges.some((edge) => edge.axis === 'rings' && edge.positive
        || edge.curved && Math.abs(edge.offset) > epsilon)
        && new Set(edges.map((edge) => edge.axis)).size > 1;
    // A band cut by a ring can have separate lobes with the same signed edges.
    // Rank those connected components using only the defining guides.
    let component = 0;
    if (canDisconnect) {
        const seen = new Uint8Array(size * size);
        function visit(index: number) {
            seen[index] = 1;
            const x = index % size + .5, y = Math.floor(index / size) + .5;
            return insideCircle(x, y) && edges.every((edge) => insideEdge(edge, x, y));
        }
        components: for (let index = 0; index < seen.length; index++) {
            if (seen[index] || !visit(index)) continue;
            let read = 0, write = 1;
            queue[0] = index;
            while (read < write) {
                const member = queue[read++];
                if (visited[member] === 1) break components;
                const x = member % size, y = Math.floor(member / size);
                for (const neighbour of [x > 0 ? member - 1 : -1, x + 1 < size ? member + 1 : -1,
                    y > 0 ? member - size : -1, y + 1 < size ? member + size : -1]) {
                    if (neighbour >= 0 && !seen[neighbour] && visit(neighbour)) queue[write++] = neighbour;
                }
            }
            component++;
        }
    }
    const subdivisionKey = gridBoundaryKey(rectangle ? straightEdges : edges.map(edgeKey), component);
    const hasInnerRing = edges.some((edge) => edge.axis === 'rings' && edge.positive);
    const preferred = hasInnerRing ? grid.subdivisions?.[subdivisionKey]?.placementAnchor : undefined;
    const boxTarget = preferred ? { x: preferred.x * size, y: preferred.y * size }
        : guides.length ? point : { x: centre, y: centre };
    const preferredX = boxTarget.x - centre, preferredY = boxTarget.y - centre;

    // The maximal-rectangle histogram uses only cells whose whole square is safe,
    // including curved edges and the inner hole of an annulus, not just corners.
    const heights = new Int32Array(size);
    let box: GridAreaBox | undefined;
    let bestSide = false, bestArea = 0, bestDistance = Infinity;
    const paths: string[] = [];
    const coverage: GridAreaBox[] = [];
    let openRuns = new Map<string, { x: number; y: number; width: number; height: number }>();
    const flush = (run: GridAreaBox) => {
        coverage.push(run);
        paths.push(`M${run.x} ${run.y}h${run.width}v${run.height}h${-run.width}Z`);
    };
    for (let y = top; y < bottom; y++) {
        const runs = new Map<string, GridAreaBox>();
        for (let x = left; x < right;) {
            if (visited[y * size + x] !== 1) { x++; continue; }
            const beginning = x;
            while (x < right && visited[y * size + x] === 1) x++;
            const key = `${beginning}:${x}`;
            const previous = openRuns.get(key);
            runs.set(key, previous ? { ...previous, height: previous.height + 1 } : { x: beginning, y, width: x - beginning, height: 1 });
        }
        for (const [key, run] of openRuns) if (!runs.has(key)) flush(run);
        openRuns = runs;
        for (let x = left; x < right; x++) heights[x] = visited[y * size + x] === 1 && safeRectangle(x, y, 1, 1) ? heights[x] + 1 : 0;
        const stack: Array<{ x: number; height: number }> = [];
        for (let x = left; x <= right; x++) {
            const height = x === right ? 0 : heights[x];
            let beginning = x;
            while (stack.length && stack[stack.length - 1].height > height) {
                const item = stack.pop()!;
                beginning = item.x;
                const candidate = { x: item.x, y: y - item.height + 1, width: x - item.x, height: item.height };
                const area = candidate.width * candidate.height;
                const boxX = candidate.x + candidate.width / 2, boxY = candidate.y + candidate.height / 2;
                const separation = (boxX - boxTarget.x) ** 2 + (boxY - boxTarget.y) ** 2;
                // Prefer boxes within 45° of the saved direction, including
                // after guide edits make a rectangle on another side larger.
                const radial = (boxX - centre) * preferredX + (boxY - centre) * preferredY;
                const lateral = (boxX - centre) * preferredY - (boxY - centre) * preferredX;
                const sameSide = preferred !== undefined && radial >= Math.abs(lateral);
                if (sameSide !== bestSide ? sameSide : area > bestArea || area === bestArea && separation < bestDistance) {
                    box = candidate; bestSide = sameSide; bestArea = area; bestDistance = separation;
                }
            }
            if (!stack.length || stack[stack.length - 1].height < height) stack.push({ x: beginning, height });
        }
    }
    for (const run of openRuns.values()) flush(run);
    if (!box) return;
    const straightBounds = boundaries.every((boundary) => boundary.axis !== 'rings'
        && (!boundary.curved || Math.abs(boundary.offset) <= epsilon)) ? candidateRectangle : undefined;
    const placementAnchor = hasInnerRing ? preferred ?? {
        x: (box.x + box.width / 2) / size, y: (box.y + box.height / 2) / size,
    } : undefined;
    const path = paths.join(' ');
    return { anchor: { ...point }, path, coverage, bounds: { x: left, y: top, width: right - left, height: bottom - top }, box, pixels: tail,
        ...(rectangle ? { rectangle } : {}), ...(straightBounds ? { straightBounds } : {}), geometry: { size, inset, signature },
        subdivisionKey, ...(placementAnchor ? { placementAnchor } : {}), straightEdges,
        key: `${signature}:${boundaries.map((boundary) => Number(boundary.positive)).join('')}:${path}` };

}
