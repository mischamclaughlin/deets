import type { Scene, TextDefaults, TextPreset } from "../../shared/scene.ts";

/** Keep in-memory designs made before named presets editable. */
export function textPresets(scene: Scene): TextPreset[] {
    return scene.textPresets ?? [];
}

export function defaultTextPresetId(scene: Scene): string | null {
    return scene.defaultTextPresetId ?? textPresets(scene)[0]?.id ?? null;
}

export function nextTextPresetId(presets: readonly TextPreset[]): string {
    let index = 1;
    while (presets.some((preset) => preset.id === `preset-${index}`)) index++;
    return `preset-${index}`;
}

export function newTextPreset(presets: readonly TextPreset[],
    { size, thickness, width, letterSpacing }: TextDefaults = { size: 88, thickness: 0, width: 100, letterSpacing: 1 }): TextPreset {
    let name = "New preset";
    let suffix = 2;
    while (presets.some((preset) => preset.name.trim().toLowerCase() === name.toLowerCase())) name = `New preset ${suffix++}`;
    return { id: nextTextPresetId(presets), name, size, thickness, width, letterSpacing };
}
