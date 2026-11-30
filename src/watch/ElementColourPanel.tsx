import { SettingsGroup } from "./SettingsGroup.tsx";
import { useEffect, useState, type SetStateAction } from "react";
import { defaultZoneColours, type ColourChannel, type ColourPresetChannel, type Scene } from "../../shared/scene.ts";
import { setElementColour, setElementsColourPreset } from "./api.ts";
import { applyBatchPreset } from "./batch-presets.ts";
import { TextBackgroundControls } from "./TextBackgroundControls.tsx";
import { ColourInput } from "./ColourInput.tsx";
import { WorkspaceIcon } from "./WorkspaceIcon.tsx";
import { stageSelectionEdit } from "./selection-edit.ts";
import { commonValue } from "./selection-values.ts";

type Channel = ColourChannel;
type Change = { kind: "colour"; channel: Channel; colour: number }
    | { kind: "preset"; channel: ColourPresetChannel; presetId: string | null };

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
            const request = change.kind === "colour"
                ? stageSelectionEdit(scene, ids, async (next, id, signal) =>
                    (await setElementColour(next, id, change.channel, change.colour, signal)).scene, controller.signal)
                : change.channel === "day" || change.channel === "night" || change.channel === "both"
                    ? applyBatchPreset(scene, ids, { kind: "colour", channel: change.channel, presetId: change.presetId }, controller.signal)
                    : setElementsColourPreset(scene, ids, change.channel, change.presetId, controller.signal).then((mapping) => mapping.scene);
            void request.then((next) => {
                if (controller.signal.aborted) return;
                onSceneChange((current) => current === scene ? next : current);
                setPending((current) => current.filter((item) => item !== change));
                setError(undefined);
            }).catch((failure) => {
                if (controller.signal.aborted) return;
                setPending((current) => current.filter((item) => item !== change));
                setError(failure instanceof Error ? failure.message : "The element colour could not change.");
            });
        }, 150);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [pending, scene, elementId, elementIds, onSceneChange]);
    const presets = scene.colourPresets ?? [];
    const pairedId = commonValue(elements.map((item) => item.colourPresetId === item.nightColourPresetId ? item.colourPresetId ?? "" : undefined));
    const pairedChange = pending.find((item) => item.channel === "both");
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
        {(["day", "night"] as const).flatMap((appearance) => zones
            ? ([0, 1, 2, 3, 4] as const).map((index): Channel => `${appearance}:zone:${index}`)
            : [appearance]).map((channel) => {
            const night = channel.startsWith("night");
            const band = channel.includes(":zone:") ? Number(channel.at(-1)) : undefined;
            const label = `${night ? "Night" : "Day"}${band === undefined ? "" : ` band ${band + 1}`}`;
            const change = pending.findLast((item) => item.channel === channel || item.channel === "both");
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
                    <select value={presetId ?? "__mixed__"} onChange={(event) => queue({ channel, kind: "preset", presetId: event.target.value || null })}>
                        {presetId === undefined && <option value="__mixed__" disabled>Mixed</option>}
                        <option value="">Custom</option>
                        {presets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                </label>}
                <ColourInput label={`${label} colour`} value={colour}
                    disabled={values.some((item) => !!item.presetId) || change?.kind === "preset"}
                    onChange={(value) => queue({ channel, kind: "colour", colour: value })} />
            </div>;
        })}
        <TextBackgroundControls scene={scene} elementId={elementId} elementIds={elementIds} onSceneChange={onSceneChange} />
        {pending.length > 0 && !error && <p className="typography-status" role="status">Updating colours…</p>}
        {error && <p className="typography-status" role="alert">{error}</p>}
    </SettingsGroup>;
}
