import { SettingsGroup } from "./SettingsGroup.tsx";
import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import { defaultZoneColours, type ColourChannel, type ColourPreset, type ColourPresetChannel, type Scene } from "../../shared/scene.ts";
import { setColourPresets, setElementColour, setElementsColourPreset } from "./api.ts";
import { applyBatchPreset } from "./batch-presets.ts";
import { TextBackgroundControls } from "./TextBackgroundControls.tsx";
import { ColourInput } from "./ColourInput.tsx";
import { WorkspaceIcon } from "./WorkspaceIcon.tsx";
import { stageSelectionEdit } from "./selection-edit.ts";
import { commonValue } from "./selection-values.ts";
import { newColourPreset, nextColourPresetId } from "./colour-presets.ts";

type Channel = ColourChannel;
type Change = { kind: "colour"; channel: Channel; colour: number }
    | { kind: "preset"; channel: ColourPresetChannel; presetId: string | null }
    | { kind: "create"; channel: "both"; draft: Omit<ColourPreset, "id"> };

export function ElementColourPanel({ scene, elementId, elementIds, onSceneChange }: {
    scene: Scene;
    elementId: string;
    elementIds?: readonly string[];
    onSceneChange: (scene: SetStateAction<Scene>) => void;
}) {
    const elements = scene.elements.filter((item) => elementIds ? elementIds.includes(item.id) : item.id === elementId);
    const zones = elements.every((item) => item.source === "heartZones" || item.source === "temperatureZones");
    const [pending, setPending] = useState<Change[]>([]);
    const [error, setError] = useState<string>();
    const [presetDraft, setPresetDraft] = useState<Omit<ColourPreset, "id">>();
    const newPresetButton = useRef<HTMLButtonElement>(null);
    const closePresetForm = useCallback(() => {
        setPresetDraft(undefined);
        requestAnimationFrame(() => {
            const button = newPresetButton.current;
            if (button && button.ownerDocument.activeElement === button.ownerDocument.body) button.focus({ preventScroll: true });
        });
    }, [setPresetDraft]);
    function queue(change: Change) {
        setPending((current) => change.channel === "both" ? [change] : [...current.filter((item) => item.channel !== change.channel), change]);
        setError(undefined);
    }
    useEffect(() => {
        const change = pending[0];
        if (!change) return;
        const controller = new AbortController();
        const timer = setTimeout(() => {
            const ids = elementIds ?? [elementId];
            const presets = scene.colourPresets ?? [];
            const request = change.kind === "create"
                ? setColourPresets(scene, [...presets, { ...change.draft, id: nextColourPresetId(presets) }], controller.signal).then((mapping) => mapping.scene)
                : change.kind === "colour"
                ? stageSelectionEdit(scene, ids, async (next, id, signal) =>
                    (await setElementColour(next, id, change.channel, change.colour, signal)).scene, controller.signal)
                : change.channel === "day" || change.channel === "night" || change.channel === "both"
                    ? applyBatchPreset(scene, ids, { kind: "colour", channel: change.channel, presetId: change.presetId }, controller.signal)
                    : setElementsColourPreset(scene, ids, change.channel, change.presetId, controller.signal).then((mapping) => mapping.scene);
            void request.then((next) => {
                if (controller.signal.aborted) return;
                onSceneChange((current) => current === scene ? next : current);
                if (change.kind === "create") closePresetForm();
                setPending((current) => current.filter((item) => item !== change));
                setError(undefined);
            }).catch((failure) => {
                if (controller.signal.aborted) return;
                setPending((current) => current.filter((item) => item !== change));
                setError(failure instanceof Error ? failure.message
                    : change.kind === "create" ? "The colour preset could not be created." : "The element colour could not change.");
            });
        }, 150);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [pending, scene, elementId, elementIds, onSceneChange, closePresetForm]);
    const presets = scene.colourPresets ?? [];
    const pairedId = commonValue(elements.map((item) => item.colourPresetId === item.nightColourPresetId ? item.colourPresetId ?? "" : undefined));
    const colourChanges = pending.filter((item) => item.kind !== "create");
    const creatingPreset = colourChanges.length !== pending.length;
    const pairedChange = colourChanges.find((item) => item.channel === "both");
    const pairedChoice = pairedChange?.kind === "preset" ? pairedChange.presetId ?? "" : pairedId ?? (elementIds ? "__mixed__" : "");
    return <SettingsGroup title="Colours">
        {!!presets.length && <label className="font-choice">
            Day and Night preset
            <select value={pairedChoice} disabled={pending.length > 0}
                onChange={(event) => queue({ channel: "both", kind: "preset", presetId: event.target.value === "__custom__" ? null : event.target.value })}>
                <option value="" disabled>Choose preset…</option>
                {pairedChoice === "__mixed__" && <option value="__mixed__" disabled>Mixed</option>}
                <option value="__custom__">Custom (unlink both)</option>
                {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
            </select>
        </label>}
        {presetDraft ? <form aria-label="New colour preset" className="colour-channel colour-preset-form" onKeyDown={(event) => {
            if (event.key !== "Escape" || creatingPreset) return;
            event.preventDefault();
            event.stopPropagation();
            setError(undefined);
            closePresetForm();
        }} onSubmit={(event) => {
            event.preventDefault();
            if (pending.length || !presetDraft.name.trim() || presets.length >= 20) return;
            queue({ kind: "create", channel: "both", draft: { ...presetDraft, name: presetDraft.name.trim() } });
        }}>
            <label className="font-choice">Preset name
                <input type="text" name="preset-name" autoFocus required maxLength={40} disabled={creatingPreset}
                    value={presetDraft.name} onChange={(event) => setPresetDraft({ ...presetDraft, name: event.target.value })} />
            </label>
            <ColourInput label="Preset day colour" value={presetDraft.colour} disabled={creatingPreset}
                onChange={(colour) => setPresetDraft({ ...presetDraft, colour })} />
            <ColourInput label="Preset night colour" value={presetDraft.nightColour} disabled={creatingPreset}
                onChange={(nightColour) => setPresetDraft({ ...presetDraft, nightColour })} />
            <div className="element-box-actions">
                <button type="submit" disabled={pending.length > 0 || !presetDraft.name.trim() || presets.length >= 20}>Save preset</button>
                <button type="button" disabled={creatingPreset} onClick={() => {
                    setError(undefined);
                    closePresetForm();
                }}>Cancel</button>
            </div>
        </form> : <button ref={newPresetButton} type="button" className="add-element" disabled={pending.length > 0 || presets.length >= 20}
            data-tooltip={presets.length >= 20 ? "This design already has 20 colour presets." : "Save a reusable Day and Night colour pair."}
            onClick={() => {
                const primary = elements.find((item) => item.id === elementId);
                const { name, colour, nightColour } = newColourPreset(presets, primary?.colour, primary?.nightColour);
                setPresetDraft({ name, colour, nightColour });
                setError(undefined);
            }}>New colour preset</button>}
        {creatingPreset && <p className="typography-status" role="status">Creating colour preset…</p>}
        {presetDraft && error && <p className="typography-status" role="alert">{error}</p>}
        {(["day", "night"] as const).flatMap((appearance) => zones
            ? ([0, 1, 2, 3, 4] as const).map((index): Channel => `${appearance}:zone:${index}`)
            : [appearance]).map((channel) => {
            const night = channel.startsWith("night");
            const band = channel.includes(":zone:") ? Number(channel.at(-1)) : undefined;
            const label = `${night ? "Night" : "Day"}${band === undefined ? "" : ` band ${band + 1}`}`;
            const change = colourChanges.findLast((item) => item.channel === channel || item.channel === "both");
            const values = elements.map((element) => {
                const wholePreset = night ? element.nightColourPresetId : element.colourPresetId;
                const savedPreset = band === undefined ? wholePreset
                    : (night ? element.nightZoneColourPresetIds : element.zoneColourPresetIds)?.[band] ?? wholePreset;
                const presetId = change ? change.kind === "preset" ? change.presetId : null : savedPreset;
                const preset = presets.find((item) => item.id === presetId);
                const presetColour = night ? preset?.nightColour ?? preset?.colour : preset?.colour;
                const colour = change?.kind === "colour" ? change.colour
                    : presetColour ?? (band === undefined ? (night ? element.nightColour : element.colour)
                        : (night ? element.nightZoneColours : element.zoneColours)?.[band] ?? defaultZoneColours[band]);
                return { presetId: presetId ?? "", colour };
            });
            const presetId = commonValue(values.map((item) => item.presetId));
            const colour = commonValue(values.map((item) => item.colour));
            return <div key={channel} className="colour-channel">
                <div className="colour-channel-heading"><WorkspaceIcon kind={night ? "moon" : "sun"} />
                    {label}
                </div>
                {!!presets.length && <label className="font-choice">
                    {label} preset
                    <select value={presetId ?? "__mixed__"} disabled={creatingPreset} onChange={(event) => queue({ channel, kind: "preset", presetId: event.target.value || null })}>
                        {presetId === undefined && <option value="__mixed__" disabled>Mixed</option>}
                        <option value="">Custom</option>
                        {presets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                </label>}
                <ColourInput label={`${label} colour`} value={colour}
                    disabled={creatingPreset || values.some((item) => !!item.presetId) || change?.kind === "preset"}
                    onChange={(value) => queue({ channel, kind: "colour", colour: value })} />
            </div>;
        })}
        <TextBackgroundControls scene={scene} elementId={elementId} elementIds={elementIds} onSceneChange={onSceneChange} />
        {colourChanges.length > 0 && !error && <p className="typography-status" role="status">Updating colours…</p>}
        {!presetDraft && error && <p className="typography-status" role="alert">{error}</p>}
    </SettingsGroup>;
}
