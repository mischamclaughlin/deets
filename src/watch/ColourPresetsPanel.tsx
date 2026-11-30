import { elementPresetIds } from "./preset-selection.ts";
import { usePresetSelection } from "./usePresetSelection.ts";
import { useEffect, useState, type SetStateAction } from "react";
import type { ColourPreset, Scene } from "../../shared/scene.ts";
import { setColourPresets, setElementsColourPreset } from "./api.ts";
import { ColourInput } from "./ColourInput.tsx";
import { PresetList } from "./PresetList.tsx";
import { WorkspaceIcon } from "./WorkspaceIcon.tsx";
import { newColourPreset } from "./colour-presets.ts";

type PresetChange =
    | { kind: "edit"; base: string; presets: ColourPreset[] }
    | { kind: "apply"; elementIds: string[]; presetId: string };

export function ColourPresetsPanel({ scene, elementId, onSceneChange }: {
    scene: Scene;
    elementId?: string;
    onSceneChange: (scene: SetStateAction<Scene>) => void;
}) {
    const [pending, setPending] = useState<PresetChange>();
    const [error, setError] = useState<string>();
    const savedKey = JSON.stringify(scene.colourPresets ?? []);
    const presets = pending?.kind === "edit" ? pending.presets : scene.colourPresets ?? [];
    const [selectedId, setSelectedId] = usePresetSelection(elementId, elementPresetIds(scene, elementId).colour);
    const selected = presets.find((preset) => preset.id === selectedId);
    const applying = pending?.kind === "apply";

    useEffect(() => {
        if (!pending) return;
        const controller = new AbortController();
        const timer = setTimeout(() => {
            if (pending.kind === "edit" && pending.base !== savedKey) {
                setPending(undefined);
                setError("Colour presets changed. Try that edit again.");
                return;
            }
            const request = pending.kind === "edit"
                ? setColourPresets(scene, pending.presets, controller.signal)
                : setElementsColourPreset(scene, pending.elementIds, "both", pending.presetId, controller.signal);
            void request.then((layout) => {
                if (controller.signal.aborted) return;
                onSceneChange((current) => current === scene ? layout.scene : current);
                setPending(undefined);
                setError(undefined);
            }).catch((failure) => {
                if (controller.signal.aborted) return;
                setPending(undefined);
                setError(failure instanceof Error ? failure.message : "The colour preset could not be updated.");
            });
        }, pending.kind === "edit" ? 200 : 0);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [pending, savedKey, scene, onSceneChange]);

    function updatePresets(next: ColourPreset[]) {
        setPending((current) => ({ kind: "edit", base: current?.kind === "edit" ? current.base : savedKey, presets: next }));
        setError(undefined);
    }

    function edit(changes: Partial<ColourPreset>) {
        updatePresets(presets.map((preset) => preset.id === selected?.id ? { ...preset, ...changes } : preset));
    }

    return <div className="preset-library">
        <button type="button" className="add-element" disabled={applying || presets.length >= 20} onClick={() => {
            const source = selected ?? presets[0];
            const preset = newColourPreset(presets, source?.colour, source?.nightColour);
            updatePresets([...presets, preset]);
            setSelectedId(preset.id);
        }} data-tooltip="Save Day and Night colours to update linked elements together.">New colour preset</button>
        <PresetList label="Colour presets" presets={presets} expandedId={selected?.id} onToggle={setSelectedId} disabled={applying}
            preview={(preset) => <span className="preset-swatches" aria-hidden="true">
                <WorkspaceIcon kind="sun" />
                <span className="preset-swatch" style={{ backgroundColor: `#${preset.colour.toString(16).padStart(6, "0")}` }} />
                <WorkspaceIcon kind="moon" />
                <span className="preset-swatch" style={{ backgroundColor: `#${(preset.nightColour ?? preset.colour).toString(16).padStart(6, "0")}` }} />
            </span>}>
            {selected && <>
                <label className="font-choice">Name
                    <input type="text" value={selected.name} maxLength={40} disabled={applying}
                        onChange={(event) => edit({ name: event.target.value })} />
                </label>
                <ColourInput label="Day colour" value={selected.colour} disabled={applying}
                    onChange={(colour) => edit({ colour, nightColour: selected.nightColour ?? selected.colour })} />
                <ColourInput label="Night colour" value={selected.nightColour ?? selected.colour} disabled={applying}
                    onChange={(nightColour) => edit({ nightColour })} />
                <button type="button" className="add-element" disabled={!!pending || !scene.elements.length}
                    data-tooltip="Link both colours to every existing element, including chart bands. You can customise individual colours afterwards."
                    onClick={() => {
                        setPending({ kind: "apply", elementIds: scene.elements.map((element) => element.id), presetId: selected.id });
                        setError(undefined);
                    }}>Apply to all elements</button>
                <button type="button" className="add-element preset-delete" disabled={applying} onClick={() => {
                    updatePresets(presets.filter((preset) => preset.id !== selected.id));
                    setSelectedId(undefined);
                }}>Delete colour preset</button>
            </>}
        </PresetList>
        {pending && !error && <p className="typography-status" role="status">
            {applying ? "Applying colour preset…" : "Updating colour presets…"}
        </p>}
        {error && <p className="typography-status" role="alert">{error}</p>}
    </div>;
}
