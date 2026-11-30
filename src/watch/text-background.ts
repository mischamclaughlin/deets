import { isEditableTextSource, type Scene } from "../../shared/scene.ts";

export const supportsTextBackground = (source: string) => source !== "secondsRing" && isEditableTextSource(source);

/** Background edits preserve glyph colours, geometry and the element's layer. */
export function setTextBackground(scene: Scene, ids: string | readonly string[], night: boolean, colour: number | undefined): Scene {
    if (colour !== undefined && (!Number.isInteger(colour) || colour < 0 || colour > 0xffffff)) return scene;
    const selected = typeof ids === "string" ? [ids] : ids;
    const key = night ? "nightBackgroundColour" : "backgroundColour";
    const elements = scene.elements.map((element) => {
        if (!selected.includes(element.id) || !supportsTextBackground(element.source) || element[key] === colour) return element;
        const changed = { ...element };
        if (colour === undefined) delete changed[key];
        else changed[key] = colour;
        return changed;
    });
    return elements.some((element, index) => element !== scene.elements[index]) ? { ...scene, elements } : scene;
}
