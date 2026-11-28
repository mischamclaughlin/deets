import { elementPresetIds } from "./preset-selection.ts";
import { usePresetSelection } from "./usePresetSelection.ts";
import { useEffect, useState, type SetStateAction } from "react";
import type { ColourPreset, Scene } from "../../shared/scene.ts";
import { setColourPresets, setElementsColourPreset } from "./api.ts";
import { ColourInput } from "./ColourInput.tsx";

type PresetChange =
    | { kind: "edit"; presets: ColourPreset[] }
    | { kind: "apply"; elementIds: string[]; presetId: string };

export function ColourPresetsPanel({ scene, elementId, onSceneChange }: {
    scene: Scene;
    elementId?: string;
    onSceneChange: (scene: SetStateAction<Scene>) => void;
}) {
    const [pending, setPending] = useState<PresetChange>();
    const [error, setError] = useState<string>();
    const presets = pending?.kind === "edit" ? pending.presets : scene.colourPresets ?? [];
    const [selectedId, setSelectedId] = usePresetSelection(elementId, elementPresetIds(scene, elementId).colour, presets[0]?.id);
    const selected = presets.find((preset) => preset.id === selectedId) ?? presets[0];
    const applying = pending?.kind === "apply";

    useEffect(() => {
        if (!pending) return;
        const controller = new AbortController();
        const timer = setTimeout(() => {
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
    }, [pending, scene, onSceneChange]);

    function updatePresets(next: ColourPreset[]) {
        setPending({ kind: "edit", presets: next });
        setError(undefined);
    }

    function edit(changes: Partial<ColourPreset>) {
        updatePresets(presets.map((preset) => preset.id === selected?.id ? { ...preset, ...changes } : preset));
    }

    return <section aria-labelledby="colour-presets-heading">
        <h2 id="colour-presets-heading">Colour presets</h2>
        {!selected && <p className="preset-empty">Save Day and Night colours to update linked elements together.</p>}
        {selected && <>
            <label className="font-choice">Preset
                <select value={selected.id} disabled={applying} onChange={(event) => setSelectedId(event.target.value)}>
                    {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
                </select>
            </label>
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
        </>}
        <button type="button" className="add-element" disabled={applying || presets.length >= 20} onClick={() => {
            let index = 1;
            while (presets.some((preset) => preset.id === `colour-${index}`)) index++;
            const id = `colour-${index}`;
            let name = "New colour";
            let suffix = 2;
            while (presets.some((preset) => preset.name.trim().toLowerCase() === name.toLowerCase())) name = `New colour ${suffix++}`;
            const colour = selected?.colour ?? 0xffffff;
            updatePresets([...presets, { id, name, colour, nightColour: selected?.nightColour ?? colour }]);
            setSelectedId(id);
        }}>New preset</button>
        <button type="button" className="add-element preset-delete" disabled={applying || !selected} onClick={() => {
            const remaining = presets.filter((preset) => preset.id !== selected?.id);
            updatePresets(remaining);
            setSelectedId(remaining[0]?.id);
        }}>Delete colour preset</button>
        {pending && !error && <p className="typography-status" role="status">
            {applying ? "Applying colour preset…" : "Updating colour preset…"}
        </p>}
        {error && <p className="typography-status" role="alert">{error}</p>}
    </section>;
}
