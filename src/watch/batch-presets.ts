import { isEditableTextSource, type Scene } from "../../shared/scene.ts";
import { applyTextPreset, setElementsColourPreset } from "./api.ts";

export type BatchPreset = { kind: "text"; presetId: string | null }
    | { kind: "colour"; channel: "day" | "night" | "both"; presetId: string | null };

/** Validate every element before publishing a single, atomic editor snapshot. */
export async function applyBatchPreset(scene: Scene, ids: readonly string[], change: BatchPreset, signal?: AbortSignal): Promise<Scene> {
    const selected = new Set(ids);
    const elements = scene.elements.filter((element) => selected.has(element.id) &&
        (change.kind !== "text" || (isEditableTextSource(element.source) && element.source !== "secondsRing")));
    signal?.throwIfAborted();
    if (!elements.length) return scene;
    if (change.kind === "colour") {
        const mapped = await setElementsColourPreset(scene, elements.map((element) => element.id), change.channel, change.presetId, signal);
        signal?.throwIfAborted();
        return mapped.scene;
    }

    let next = scene;
    for (const element of elements) {
        const mapped = await applyTextPreset(next, element.id, change.presetId, signal);
        signal?.throwIfAborted();
        next = mapped.scene;
    }
    return next;
}
