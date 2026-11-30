import type { Scene } from "../../shared/scene.ts";

/** Validate a selection edit in a private working scene so failures cannot publish partial edits. */
export async function stageSelectionEdit(scene: Scene, ids: readonly string[],
    edit: (scene: Scene, id: string, signal?: AbortSignal) => Promise<Scene>,
    signal?: AbortSignal): Promise<Scene> {
    const targets = new Set(ids);
    if (!targets.size || [...targets].some((id) => !scene.elements.some((element) => element.id === id)))
        throw new Error("Select the layers again before editing them.");
    let working = scene;
    for (const id of targets) {
        signal?.throwIfAborted();
        working = await edit(working, id, signal);
    }
    signal?.throwIfAborted();
    return working;
}
