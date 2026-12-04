import { SettingsGroup } from "./SettingsGroup.tsx";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { DateSource, Scene } from "../../shared/scene.ts";
import { setDateSource } from "./api.ts";
import { dateModes } from "./date.ts";
import { stageSelectionEdit } from "./selection-edit.ts";

export function DateDisplayPanel({ scene, elementId, elementIds, onSceneChange }: {
    scene: Scene;
    elementId: string;
    elementIds?: readonly string[];
    onSceneChange: Dispatch<SetStateAction<Scene>>;
}) {
    const selected = scene.elements.filter((element) => elementIds?.includes(element.id) ?? element.id === elementId);
    const multiple = selected.length > 1;
    const [requested, setRequested] = useState<DateSource>();
    const [error, setError] = useState<string>();

    useEffect(() => {
        if (!requested) return;
        const controller = new AbortController();
        void stageSelectionEdit(scene, elementIds ?? [elementId], async (working, id, signal) =>
            working.elements.find((item) => item.id === id)?.source === requested
                ? working : (await setDateSource(working, id, requested, signal)).scene, controller.signal).then((next) => {
            if (controller.signal.aborted) return;
            onSceneChange((current) => current === scene ? next : current);
            setRequested(undefined);
            setError(undefined);
        }).catch((failure) => {
            if (controller.signal.aborted) return;
            setRequested(undefined);
            setError(failure instanceof Error ? failure.message : "The date display could not change.");
        });
        return () => controller.abort();
    }, [requested, scene, elementId, elementIds, onSceneChange]);

    return <SettingsGroup title="Date">
        <div className="clock-modes" role="group" aria-label="Date display" aria-disabled={multiple || undefined}>
            {dateModes.map((mode) => (
                <button key={mode.source} type="button" aria-label={mode.name}
                    aria-pressed={selected.some((element) => (requested ?? element.source) === mode.source)}
                    disabled={multiple || requested !== undefined}
                    onClick={() => {
                        if (selected.every((element) => element.source === mode.source)) return;
                        setError(undefined);
                        setRequested(mode.source);
                    }}>
                    {mode.label}
                </button>
            ))}
        </div>
        {requested && <p className="typography-status" role="status">Updating date…</p>}
        {error && <p className="typography-status" role="alert">{error}</p>}
    </SettingsGroup>;
}
