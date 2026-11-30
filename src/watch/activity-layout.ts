import { devices, type Scene, type SceneElement } from "../../shared/scene.ts";
import { activityParts } from "./library-catalogue.ts";

export type IconPosition = "above" | "below";

/** Read the actual geometry so independent dragging and resizing stay editable. */
export function activityLayout(scene: Scene, activityId: string) {
    const value = scene.elements.find((element) => element.id === activityId);
    const parts = value && activityParts[value.source as keyof typeof activityParts];
    const icon = parts && scene.elements.find((element) => element.activityId === activityId && element.source === parts.icon);
    if (!value || !icon || !parts) return;
    const position: IconPosition = icon.y + icon.height / 2 <= value.y + value.height / 2 ? "above" : "below";
    const gap = Math.max(0, position === "above" ? value.y - icon.y - icon.height : icon.y - value.y - value.height);
    return { value, icon, parts, position, gap };
}

function centredIconX(value: SceneElement, icon: SceneElement): number {
    return value.x + Math.floor((value.width - icon.width) / 2);
}

/** Whole-pixel gaps at which the centred icon fits on its current side of the data. */
export function activityGapBounds(scene: Scene, { value, icon, position }: NonNullable<ReturnType<typeof activityLayout>>) {
    const size = devices[scene.device];
    const x = centredIconX(value, icon);
    if (x < 0 || x + icon.width > size) return;

    let top = 0;
    let bottom: number = size;
    if (scene.edgeInset !== undefined) {
        const centre = size / 2;
        const radius = centre - scene.edgeInset;
        const farX = Math.max(Math.abs(x - centre), Math.abs(x + icon.width - centre));
        if (farX > radius) return;
        const halfChord = Math.sqrt(radius ** 2 - farX ** 2);
        top = Math.ceil(centre - halfChord);
        bottom = Math.floor(centre + halfChord);
    }
    if (bottom - top < icon.height) return;
    const anchor = position === "above" ? value.y - icon.height : value.y + value.height;
    const min = Math.max(0, position === "above" ? anchor - (bottom - icon.height) : top - anchor);
    const max = position === "above" ? anchor - top : bottom - icon.height - anchor;
    return max >= min ? { min, max } : undefined;
}

/** Arrange linked boxes; the native layout API validates the resulting boundary. */
export function arrangeActivity(scene: Scene, activityId: string, position: IconPosition, gap: number): Scene {
    if ((position !== "above" && position !== "below") || !Number.isInteger(gap) || gap < 0 || gap > devices[scene.device])
        throw new Error(`Enter a whole-pixel gap from 0 to ${devices[scene.device]}.`);
    const layout = activityLayout(scene, activityId);
    if (!layout) throw new Error("Choose activity data with a linked icon.");
    const { value, icon } = layout;
    const y = position === "above" ? value.y - icon.height - gap : value.y + value.height + gap;
    return { ...scene, elements: scene.elements.map((element) => {
        if (element.id === icon.id)
            return { ...element, x: centredIconX(value, icon), y };
        return element;
    }) };
}
