import type { ColourPreset } from "../../shared/scene.ts";

/** Styles edits own the preset's name and original colours. */
export function colourPresetDraft(presets: readonly ColourPreset[] = []) {
    return presets.map(({ id, name, colour, nightColour }) => ({ id, name, colour, nightColour }));
}

export function nextColourPresetId(presets: readonly ColourPreset[]): string {
    let index = 1;
    while (presets.some((preset) => preset.id === `colour-${index}`)) index++;
    return `colour-${index}`;
}

export function newColourPreset(presets: readonly ColourPreset[], colour = 0xffffff, nightColour = colour): ColourPreset {
    let name = "New colour";
    let suffix = 2;
    while (presets.some((preset) => preset.name.trim().toLowerCase() === name.toLowerCase())) name = `New colour ${suffix++}`;
    return { id: nextColourPresetId(presets), name, colour, nightColour };
}
