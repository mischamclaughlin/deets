import { devices, isEditableTextSource, type Scene, type SceneElement } from '../../shared/scene.ts';
import { linkedElementIds, type EditorLayout } from './editor-layout.ts';
import type { GridAreaBox } from './grid-area.ts';

export type LayoutAction = 'left' | 'centreX' | 'right' | 'top' | 'centreY' | 'bottom' | 'distributeX' | 'distributeY';
export type SpacingAction = Extract<LayoutAction, 'distributeX' | 'distributeY'>;
export type SpacingAxis = 'row' | 'column';
export const spacingModes = ['between', 'around', 'evenly', 'fill'] as const;
export type SpacingMode = typeof spacingModes[number];
export interface GroupArrangementOptions { axis: SpacingAxis; gap: number }
interface SpacingOptions { spacing?: SpacingMode; gap?: number; selectionBounds?: GridAreaBox }

/** Largest inset that keeps the full native boxes inside the content circle. */
export function maxEdgeClearance(scene: Scene): number {
    const centre = devices[scene.device] / 2;
    let requiredRadius = 1;
    for (const { source, x, y, width, height } of scene.elements) {
        // Native validation exempts the seconds ring and area fills from the inset.
        if (source === 'secondsRing' || source === 'areaFill') continue;
        const farX = Math.max(Math.abs(x - centre), Math.abs(x + width - centre));
        const farY = Math.max(Math.abs(y - centre), Math.abs(y + height - centre));
        requiredRadius = Math.max(requiredRadius, Math.sqrt(farX ** 2 + farY ** 2));
    }
    return Math.max(0, Math.floor(centre - requiredRadius));
}

function boundsOf(elements: SceneElement[]): GridAreaBox {
    const x = Math.min(...elements.map((element) => element.x));
    const y = Math.min(...elements.map((element) => element.y));
    return { x, y, width: Math.max(...elements.map((element) => element.x + element.width)) - x,
        height: Math.max(...elements.map((element) => element.y + element.height)) - y };
}

/** Native element boxes including the full extent of each selected layer. */
export function groupBounds(scene: Scene, ids: readonly string[]): GridAreaBox | undefined {
    const selected = new Set(ids);
    const elements = scene.elements.filter((element) => selected.has(element.id));
    return elements.length && elements.length === selected.size ? boundsOf(elements) : undefined;
}

/** Round cumulative boundaries once, so fractional shares never accumulate pixel drift. */
export function spacingSlots(sizes: readonly number[], extent: number, mode: SpacingMode, gap: number,
    rigid: readonly boolean[] = []) {
    if (!sizes.length || ![extent, ...sizes].every((size) => Number.isSafeInteger(size) && size > 0))
        throw new Error('Choose a target with room for each item.');
    if (!Number.isSafeInteger(gap) || gap < 0) throw new Error('Enter a whole-pixel gap of zero or more.');
    if (!spacingModes.includes(mode)) throw new Error('Choose a spacing mode.');
    const count = sizes.length;
    if (mode === 'fill') {
        const resizableCount = sizes.filter((_, index) => !rigid[index]).length;
        const reserved = sizes.reduce((sum, size, index) => sum + (rigid[index] ? size : 0), 0);
        const available = extent - gap * (count - 1) - reserved;
        if (!resizableCount && available !== 0)
            throw new Error('Fill needs a resizable item or a target that fits the rigid items and exact gaps.');
        if (available < resizableCount)
            throw new Error('Reduce the gap or enlarge the target to fit rigid items and give each resizable box at least one pixel.');
        let start = 0;
        let resizableIndex = 0, allocated = 0;
        return sizes.map((original, index) => {
            let size = original;
            if (!rigid[index]) {
                const boundary = Math.round(++resizableIndex * available / resizableCount);
                size = boundary - allocated;
                allocated = boundary;
            }
            const slot = { start, size };
            start += size + gap;
            return slot;
        });
    }
    const free = extent - sizes.reduce((sum, size) => sum + size, 0);
    const intervals = mode === 'between' ? Math.max(1, count - 1) : mode === 'around' ? count : count + 1;
    if (free < 0 || (count > 1 && free < gap * intervals))
        throw new Error('Enlarge the target, reduce the gap or choose Fill to avoid overlap.');
    const outer = mode === 'between' ? 0 : mode === 'around' ? 0.5 : 1;
    let occupied = 0;
    return sizes.map((size, index) => {
        const start = occupied + Math.round((index + outer) * free / intervals);
        occupied += size;
        return { start, size };
    });
}

/** Rigid units follow activity links and the supplied movement groups in stacking order. */
export function layoutUnits(scene: Scene, ids: readonly string[], layout?: EditorLayout) {
    if (!ids.length || ids.some((id) => !scene.elements.some((element) => element.id === id))) throw new Error('Select the layers again.');
    const selected = new Set(ids.flatMap((id) => linkedElementIds(scene, id, layout)));
    if ([...selected].some((id) => layout?.lockedIds.includes(id))) throw new Error('Unlock the selected layers before arranging them.');
    const elements = scene.elements.filter((element) => selected.has(element.id));
    if (elements.some((element) => element.source === 'secondsRing')) throw new Error('The outer seconds ring cannot be arranged.');
    const seen = new Set<string>();
    return elements.flatMap((element) => {
        if (seen.has(element.id)) return [];
        const memberIds = linkedElementIds(scene, element.id, layout);
        const members = elements.filter((item) => memberIds.includes(item.id));
        members.forEach((item) => seen.add(item.id));
        return [{ ...boundsOf(members), members }];
    });
}

export function groupMemberUnits(scene: Scene, layout: EditorLayout | undefined, groupId: string) {
    const group = layout?.groups.find((item) => item.id === groupId);
    if (!layout || !group) throw new Error('Choose an existing group.');
    const units = layoutUnits(scene, group.elementIds, { lockedIds: layout.lockedIds, groups: [] });
    if (units.some((unit) => unit.members.some((member) => !group.elementIds.includes(member.id))))
        throw new Error('Add the linked activity parts to this group before arranging its members.');
    return units;
}

/** Arrange group members inside the selection bounds or an explicit safe placement rectangle. */
export function arrangeGroupMembers(scene: Scene, layout: EditorLayout | undefined, groupId: string,
    action: LayoutAction, options: SpacingOptions = {}, target?: GridAreaBox): Scene {
    const units = groupMemberUnits(scene, layout, groupId);
    return arrange(scene, units, action, { ...options, target, checkMemberOverlap: true });
}

export function spaceGroupMembers(scene: Scene, layout: EditorLayout | undefined, groupId: string, action: SpacingAction): Scene {
    if (action !== 'distributeX' && action !== 'distributeY') throw new Error('Choose a spacing action.');
    return arrangeGroupMembers(scene, layout, groupId, action);
}

export function arrangeLayers(scene: Scene, ids: readonly string[], action: LayoutAction, layout?: EditorLayout,
    options?: SpacingOptions): Scene {
    const units = layoutUnits(scene, ids, layout);
    if (!options && (action === 'distributeX' || action === 'distributeY') && units.length < 3)
        throw new Error('Select at least three independent layers or groups.');
    return arrange(scene, units, action, options);
}

function arrange(scene: Scene, units: ReturnType<typeof layoutUnits>, action: LayoutAction,
    { spacing = 'between', gap = 0, selectionBounds, target, checkMemberOverlap }: SpacingOptions & {
        target?: GridAreaBox; checkMemberOverlap?: boolean;
    } = {}): Scene {
    if (!['left', 'centreX', 'right', 'top', 'centreY', 'bottom', 'distributeX', 'distributeY'].includes(action))
        throw new Error('Choose an alignment or distribution action.');
    if (target && (![target.x, target.y, target.width, target.height].every(Number.isSafeInteger) || target.width < 1 || target.height < 1))
        throw new Error('Choose a larger placement area.');
    if (units.length < 2 && !target) throw new Error('Select at least two independent layers or groups.');
    const horizontal = ['left', 'centreX', 'right', 'distributeX'].includes(action);
    const axis = horizontal ? 'x' : 'y', extent = horizontal ? 'width' : 'height';
    const cross = horizontal ? 'y' : 'x', crossExtent = horizontal ? 'height' : 'width';
    const bounds = target ?? selectionBounds ?? boundsOf(units.flatMap((unit) => unit.members));
    const updated = new Map<string, SceneElement>();
    if (action === 'distributeX' || action === 'distributeY') {
        // Array sort is stable, so ties follow the existing layer order.
        units.sort((a, b) => a[axis] - b[axis] || a[cross] - b[cross]);
        const rigid = units.map(({ members }) => members.length > 1 || members[0].source.endsWith('Icon'));
        const slots = spacingSlots(units.map((unit) => unit[extent]), bounds[extent], spacing, gap, rigid);
        units.forEach((unit, index) => {
            const slot = slots[index];
            if (target && unit[crossExtent] > target[crossExtent])
                throw new Error('Choose a larger area or reduce the item size on the other axis.');
            const resize = spacing === 'fill' && !rigid[index];
            const delta = bounds[axis] + slot.start - unit[axis];
            const crossDelta = target ? target[cross] + Math.floor((target[crossExtent] - unit[crossExtent]) / 2) - unit[cross] : 0;
            for (const element of unit.members) {
                updated.set(element.id, { ...element, [axis]: element[axis] + delta, [cross]: element[cross] + crossDelta,
                    ...(resize ? { [extent]: slot.size, ...(isEditableTextSource(element.source) ? { boxSizing: 'fixed' as const } : {}) } : {}) });
            }
        });
    } else {
        const placedUnits = units.map((unit) => {
            const space = bounds[extent] - unit[extent];
            const offset = ['left', 'top'].includes(action) ? 0 : ['right', 'bottom'].includes(action) ? space : Math.round(space / 2);
            return unit.members.map((element) => {
                const placed = { ...element, [axis]: element[axis] + bounds[axis] + offset - unit[axis] };
                updated.set(element.id, placed);
                return placed;
            });
        });
        if (checkMemberOverlap && placedUnits.some((members, index) => placedUnits.slice(index + 1).some((others) =>
            members.some((element) => others.some((other) =>
                element.x < other.x + other.width && element.x + element.width > other.x &&
                element.y < other.y + other.height && element.y + element.height > other.y)))))
            throw new Error('This arrangement would overlap group members. Space them apart first.');
    }
    return { ...scene, elements: scene.elements.map((element) => updated.get(element.id) ?? element) };
}
