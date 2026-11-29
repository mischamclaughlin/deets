import { devices, isEditableTextSource, type Scene } from '../../shared/scene.ts';
import { mapWatch } from './api.ts';
import { isSelectionLocked, linkedElementIds, movementLayout, type EditorLayout } from './editor-layout.ts';
import { groupBounds } from './layout-geometry.ts';

export type BoxField = 'x' | 'y' | 'width' | 'height';
export type BoxScope = 'together' | 'each';
interface BoxOptions { scope: BoxScope; layout?: EditorLayout }

/** Bounds include every layer that follows the selection during a rigid move. */
export function batchMovement(scene: Scene, ids: readonly string[], layout?: EditorLayout) {
    const movement = movementLayout(layout, ids);
    const members = new Set(ids.flatMap((id) => linkedElementIds(scene, id, movement)));
    const bounds = groupBounds(scene, [...members]);
    let unavailable: string | undefined;
    if (!bounds || ids.some((id) => !members.has(id))) unavailable = 'Select the layers again before moving them.';
    else if (isSelectionLocked([...members], layout)) unavailable = 'Unlock the selected layers and their linked parts to move them together.';
    else if (scene.elements.some((element) => members.has(element.id) && element.source === 'secondsRing'))
        unavailable = 'Deselect the outer seconds ring to move the other layers together.';
    return { members, bounds, unavailable };
}

export function changeBatchGeometry(scene: Scene, ids: readonly string[], field: BoxField, value: number, options?: BoxOptions): Scene {
    if (!['x', 'y', 'width', 'height'].includes(field)) throw new Error('Choose X, Y, width or height.');
    const size = devices[scene.device];
    const position = field === 'x' || field === 'y';
    const minimum = position ? 0 : 1;
    const maximum = position ? size - 1 : size;
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum)
        throw new Error(`Enter a whole-pixel value from ${minimum} to ${maximum}.`);
    if (options?.scope === 'together') {
        if (!position) throw new Error('Choose Each layer to change layer sizes.');
        const { members, bounds, unavailable } = batchMovement(scene, ids, options.layout);
        if (unavailable || !bounds) throw new Error(unavailable ?? 'Select the layers again before moving them.');
        const offset = value - bounds[field];
        if (!offset) return scene;
        return { ...scene, elements: scene.elements.map((element) => members.has(element.id)
            ? { ...element, [field]: element[field] + offset } : element) };
    }
    const selected = new Set(ids);
    if (!selected.size || [...selected].some((id) => !scene.elements.some((element) => element.id === id)))
        throw new Error('Select the elements again before changing their boxes.');
    if (isSelectionLocked(ids, options?.layout)) throw new Error('Unlock the selected layers before editing their boxes.');
    return { ...scene, elements: scene.elements.map((element) => {
        if (!selected.has(element.id)) return element;
        return { ...element, [field]: value,
            ...(!position && element.source === 'secondsRing' ? { width: value, height: value } : {}),
            ...(!position && isEditableTextSource(element.source) && element.source !== 'secondsRing'
                ? { boxSizing: 'fixed' as const } : {}),
        };
    }) };
}

/** The native validator accepts every changed box before one editor snapshot is published. */
export async function applyBatchGeometry(scene: Scene, ids: readonly string[], field: BoxField,
    value: number, signal?: AbortSignal, options?: BoxOptions): Promise<Scene> {
    signal?.throwIfAborted();
    const next = changeBatchGeometry(scene, ids, field, value, options);
    if (next === scene) return scene;
    const mapped = await mapWatch(next, false, signal);
    signal?.throwIfAborted();
    return mapped.scene;
}
