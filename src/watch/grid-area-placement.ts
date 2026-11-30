import { isEditableTextSource, type Scene } from "../../shared/scene.ts";

import { isSelectionLocked, linkedElementIds, type EditorLayout } from "./editor-layout.ts";
import { arrangeGroupMembers, groupBounds, groupMemberUnits, type SpacingMode } from "./layout-geometry.ts";
import type { GridAreaBox } from "./grid-area.ts";

function validBox(box: GridAreaBox): boolean {
    return [box.x, box.y, box.width, box.height].every(Number.isSafeInteger) && box.width >= 1 && box.height >= 1;
}

/** Grid geometry stays outside the scene; only explicit element boxes are saved. */
export function placeElementsInArea(scene: Scene, ids: readonly string[], box: GridAreaBox, layout?: EditorLayout): Scene {
    ids = [...new Set(ids.flatMap((id) => [id, ...linkedElementIds(scene, id)]))];
    if (isSelectionLocked(ids, layout)) throw new Error("Unlock the selected layers before placing them in an area.");
    if (!validBox(box))
        throw new Error("Choose a grid area with room for an element.");
    const selected = scene.elements.filter((element) => ids.includes(element.id));
    if (!selected.length || selected.length !== new Set(ids).size) throw new Error("Choose an existing element.");
    if (selected.some((element) => element.source === "secondsRing"))
        throw new Error("Seconds rings follow the watch boundary. Choose another element for this area.");
    const left = Math.min(...selected.map((element) => element.x));
    const top = Math.min(...selected.map((element) => element.y));
    const width = Math.max(...selected.map((element) => element.x + element.width)) - left;
    const height = Math.max(...selected.map((element) => element.y + element.height)) - top;
    const scale = Math.min(box.width / width, box.height / height);
    const groupWidth = Math.min(box.width, Math.max(1, Math.floor(width * scale)));
    const groupHeight = Math.min(box.height, Math.max(1, Math.floor(height * scale)));
    const x = box.x + Math.floor((box.width - groupWidth) / 2);
    const y = box.y + Math.floor((box.height - groupHeight) / 2);
    return { ...scene, elements: scene.elements.map((element) => {
        if (!ids.includes(element.id)) return element;
        const text = isEditableTextSource(element.source);
        const singleText = selected.length === 1 && text;
        const dx = singleText ? box.x : x + Math.floor((element.x - left) * scale);
        const dy = singleText ? box.y : y + Math.floor((element.y - top) * scale);
        return { ...element, x: dx, y: dy,
            width: singleText ? box.width : Math.max(1, Math.min(box.x + box.width - dx, Math.floor(element.width * scale))),
            height: singleText ? box.height : Math.max(1, Math.min(box.y + box.height - dy, Math.floor(element.height * scale))),
            ...(text ? { boxSizing: "fixed" as const, align: "centre" as const, verticalAlign: "middle" as const } : {}),
        };
    }) };
}

export type GroupAreaPlacement =
    | { mode: "keep" }
    | { mode: "cells"; cells: readonly GridAreaBox[] }
    | { mode: "row" | "column"; spacing: SpacingMode; gap: number };

interface PlacementUnit { ids: readonly string[]; box: GridAreaBox }

/** Units on the same visual row share a horizontal scan line, even at different heights. */
function readingOrder(units: PlacementUnit[]): PlacementUnit[] {
    const rows: PlacementUnit[][] = [];
    let bottom = -Infinity;
    for (const unit of units.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)) {
        if (unit.box.y >= bottom) {
            rows.push([]);
            bottom = unit.box.y + unit.box.height;
        } else {
            bottom = Math.min(bottom, unit.box.y + unit.box.height);
        }
        rows[rows.length - 1].push(unit);
    }
    return rows.flatMap((row) => row.sort((a, b) => a.box.x - b.box.x));
}

/** Return one complete candidate. The caller validates it with the native mapper before publishing. */
export function placeGroupInArea(scene: Scene, layout: EditorLayout | undefined, groupId: string,
    box: GridAreaBox, placement: GroupAreaPlacement): Scene {
    const group = layout?.groups.find((item) => item.id === groupId);
    if (!group) throw new Error("Choose an existing group.");
    const bounds = groupBounds(scene, group.elementIds);
    if (!bounds) throw new Error("The group changed. Select the group again.");
    if (!validBox(box)) throw new Error("Choose a grid area with room for the group.");
    if (isSelectionLocked(group.elementIds, layout))
        throw new Error("Unlock every group member before placing the group.");
    if (placement.mode === "row" || placement.mode === "column")
        return arrangeGroupMembers(scene, layout, groupId, placement.mode === "row" ? "distributeX" : "distributeY",
            { spacing: placement.spacing, gap: placement.gap }, box);

    const units = groupMemberUnits(scene, layout, groupId);
    const targets = placement.mode === "cells" ? placement.cells : [box];
    const ordered = placement.mode === "cells"
        ? readingOrder(units.map(({ members, x, y, width, height }) => ({ ids: members.map((member) => member.id), box: { x, y, width, height } })))
        : [{ ids: group.elementIds, box: bounds }];
    if (ordered.length > targets.length)
        throw new Error(`Add rows or columns to provide at least ${ordered.length} cells for this group.`);
    const offsets = new Map<string, { x: number; y: number }>();
    ordered.forEach((unit, index) => {
        const target = targets[index];
        if (!validBox(target) || target.x < box.x || target.y < box.y ||
            target.x + target.width > box.x + box.width || target.y + target.height > box.y + box.height)
            throw new Error("The cells no longer fit this area. Select the area again.");
        if (unit.box.width > target.width || unit.box.height > target.height)
            throw new Error(placement.mode === "cells"
                ? `Cell ${index + 1} needs ${unit.box.width} × ${unit.box.height} px. Reduce the gap or choose a larger area.`
                : `Choose a placement area at least ${bounds.width} × ${bounds.height} px to keep this arrangement.`);
        const x = target.x + Math.floor((target.width - unit.box.width) / 2) - unit.box.x;
        const y = target.y + Math.floor((target.height - unit.box.height) / 2) - unit.box.y;
        if (x || y) unit.ids.forEach((id) => offsets.set(id, { x, y }));
    });
    if (!offsets.size) return scene;
    return { ...scene, elements: scene.elements.map((element) => {
        const offset = offsets.get(element.id);
        return offset ? { ...element, x: element.x + offset.x, y: element.y + offset.y } : element;
    }) };
}
