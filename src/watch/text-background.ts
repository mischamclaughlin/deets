import { isEditableTextSource, type ColourPresetChannel, type Scene, type SceneElement } from "../../shared/scene.ts";

export const supportsTextBackground = (source: string) => source !== "secondsRing" && isEditableTextSource(source);

export const textBackgroundChannels = {
    day: { colour: "backgroundColour", preset: "backgroundColourPresetId" },
    night: { colour: "nightBackgroundColour", preset: "nightBackgroundColourPresetId" },
} as const;

function editTextBackground(scene: Scene, ids: string | readonly string[], edit: (element: SceneElement) => SceneElement): Scene {
    const selected = typeof ids === "string" ? [ids] : ids;
    const elements = scene.elements.map((element) =>
        selected.includes(element.id) && supportsTextBackground(element.source) ? edit(element) : element);
    return elements.some((element, index) => element !== scene.elements[index]) ? { ...scene, elements } : scene;
}

/** Manual colour and transparency replace the link for that appearance. */
export function setTextBackground(scene: Scene, ids: string | readonly string[], night: boolean, colour: number | undefined): Scene {
    if (colour !== undefined && (!Number.isInteger(colour) || colour < 0 || colour > 0xffffff)) return scene;
    const channel = textBackgroundChannels[night ? "night" : "day"];
    return editTextBackground(scene, ids, (element) => updateChannel(element, channel, colour));
}

function updateChannel(element: SceneElement, channel: typeof textBackgroundChannels.day | typeof textBackgroundChannels.night,
    colour: number | undefined, presetId?: string): SceneElement {
    if (element[channel.colour] === colour && element[channel.preset] === presetId) return element;
    const next = { ...element };
    if (colour === undefined) delete next[channel.colour];
    else next[channel.colour] = colour;
    if (presetId === undefined) delete next[channel.preset];
    else next[channel.preset] = presetId;
    return next;
}

/** Unlinking keeps the last resolved fill; a style choice enables the fill. */
export function setTextBackgroundPreset(scene: Scene, ids: readonly string[], appearance: ColourPresetChannel, presetId: string | null): Scene {
    const preset = scene.colourPresets?.find(({ id }) => id === presetId);
    if (presetId !== null && !preset) return scene;
    return editTextBackground(scene, ids, (element) => {
        let next = element;
        if (appearance !== "night")
            next = updateChannel(next, textBackgroundChannels.day, preset?.colour ?? element.backgroundColour, preset?.id);
        if (appearance !== "day")
            next = updateChannel(next, textBackgroundChannels.night, preset ? preset.nightColour ?? preset.colour : element.nightBackgroundColour, preset?.id);
        return next;
    });
}
