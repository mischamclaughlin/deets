import { elementPresetIds } from "./preset-selection.ts";
import { usePresetSelection } from "./usePresetSelection.ts";
import { PresetList } from "./PresetList.tsx";
import { TextPresetMetrics } from "./TextPresetMetrics.tsx";
import { useEffect, useState, type SetStateAction } from "react";
import type { Scene, TextPreset } from "../../shared/scene.ts";
import { setTextPresets } from "./api.ts";
import { defaultTextPresetId, newTextPreset, textPresets } from "./text-presets.ts";

export function TextPresetsPanel({ scene, elementId, onSceneChange }: { scene: Scene; elementId?: string; onSceneChange: (scene: SetStateAction<Scene>) => void }) {
    const saved = { presets: textPresets(scene), defaultPresetId: defaultTextPresetId(scene) };
    const savedKey = JSON.stringify(saved);
    const [pending, setPending] = useState<{ base: string; draft: typeof saved }>();
    const draft = pending?.draft ?? saved;
    const [selectedId, setSelectedId] = usePresetSelection(elementId, elementPresetIds(scene, elementId).text);
    const [error, setError] = useState<string>();
    const selected = draft.presets.find((preset) => preset.id === selectedId);

    useEffect(() => {
        if (!pending) return;
        const controller = new AbortController();
        const timer = setTimeout(() => {
            if (pending.base !== savedKey) {
                setPending(undefined);
                setError("Text presets changed. Try that edit again.");
                return;
            }
            void setTextPresets(scene, pending.draft.presets, pending.draft.defaultPresetId, controller.signal).then((layout) => {
                if (controller.signal.aborted) return;
                onSceneChange((current) => current === scene ? layout.scene : current);
                setPending(undefined);
                setError(undefined);
            }).catch((failure) => {
                if (controller.signal.aborted) return;
                setPending(undefined);
                setError(failure instanceof Error ? failure.message : "The text preset could not be updated.");
            });
        }, 200);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [pending, savedKey, scene, onSceneChange]);

    function updatePresets(draft: typeof saved) {
        setPending((current) => ({ base: current?.base ?? savedKey, draft }));
        setError(undefined);
    }

    function edit(changes: Partial<TextPreset>) {
        updatePresets({ ...draft, presets: draft.presets.map((preset) => preset.id === selected?.id ? { ...preset, ...changes } : preset) });
    }

    return <div className="preset-library">
        <button type="button" className="add-element" disabled={draft.presets.length >= 20} onClick={() => {
            const preset = newTextPreset(draft.presets, selected ?? draft.presets[0] ?? scene.textDefaults);
            updatePresets({ presets: [...draft.presets, preset], defaultPresetId: draft.defaultPresetId ?? preset.id });
            setSelectedId(preset.id);
        }} data-tooltip="Save reusable text size, thickness, width and spacing.">New text preset</button>
        <PresetList label="Text presets" presets={draft.presets} expandedId={selected?.id} onToggle={setSelectedId}
            preview={(preset) => <span className="preset-meta">
                {preset.id === draft.defaultPresetId && <span>Default</span>}
                <span>{preset.size} px</span>
            </span>}>
            {selected && <>
                <label className="font-choice">Name
                    <input type="text" value={selected.name} maxLength={40} onChange={(event) => edit({ name: event.target.value })} />
                </label>
                <TextPresetMetrics metrics={selected} onChange={edit} />
                <button type="button" className="add-element preset-delete" onClick={() => {
                    const presets = draft.presets.filter((preset) => preset.id !== selected.id);
                    updatePresets({ presets, defaultPresetId: draft.defaultPresetId === selected.id ? presets[0]?.id ?? null : draft.defaultPresetId });
                    setSelectedId(undefined);
                }}>Delete text preset</button>
            </>}
        </PresetList>
        {pending && !error && <p className="typography-status" role="status">Updating text presets…</p>}
        {error && <p className="typography-status" role="alert">{error}</p>}
    </div>;
}
