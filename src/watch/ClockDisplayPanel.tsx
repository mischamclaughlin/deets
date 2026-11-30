import { SettingsGroup } from "./SettingsGroup.tsx";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { ClockSource, Scene } from "../../shared/scene.ts";
import { setClockSource, setSecondsSize } from "./api.ts";
import { clockModes } from "./clock.ts";
import { stageSelectionEdit } from "./selection-edit.ts";

interface Props {
    scene: Scene;
    elementId: string;
    elementIds?: readonly string[];
    onSceneChange: Dispatch<SetStateAction<Scene>>;
}

export function ClockDisplayPanel({ scene, elementId, elementIds, onSceneChange }: Props) {
    const selected = scene.elements.filter((element) => elementIds?.includes(element.id) ?? element.id === elementId);
    const allSelected = selected.length > 0;
    const multiple = selected.length > 1;
    const hasSeconds = allSelected && selected.every((element) => element.source === "timeSeconds");
    const hasSecondsDisplay = allSelected && selected.every((element) => element.source === "seconds" || element.source === "secondsRing");
    const hasTickGeometry = allSelected && selected.every((element) => element.source === "secondsRing");
    const secondsSize = selected[0]?.secondsSize ?? "full";
    const commonSize = selected.every((element) => (element.secondsSize ?? "full") === secondsSize) ? secondsSize : "";
    const [requested, setRequested] = useState<ClockSource>();
    const [requestedSecondsSize, setRequestedSecondsSize] = useState<"full" | "half">();
    const [error, setError] = useState<string>();
    const modeIsSelected = (mode: ClockSource) => selected.some((element) => {
        const current = requested ?? element.source;
        return current === mode || (mode === "seconds" && current === "secondsRing");
    });

    useEffect(() => {
        if (!requested) return;
        const controller = new AbortController();
        void stageSelectionEdit(scene, elementIds ?? [elementId], async (working, id, signal) =>
            working.elements.find((item) => item.id === id)?.source === requested
                ? working : (await setClockSource(working, id, requested, signal)).scene, controller.signal).then((next) => {
            if (controller.signal.aborted) return;
            onSceneChange((current) => current === scene ? next : current);
            setRequested(undefined);
            setError(undefined);
        }).catch((failure) => {
            if (controller.signal.aborted) return;
            setRequested(undefined);
            setError(failure instanceof Error ? failure.message : "The time display could not change.");
        });
        return () => controller.abort();
    }, [scene, elementId, elementIds, requested, onSceneChange]);

    useEffect(() => {
        if (requestedSecondsSize === undefined) return;
        const controller = new AbortController();
        void stageSelectionEdit(scene, elementIds ?? [elementId], async (working, id, signal) =>
            (working.elements.find((item) => item.id === id)?.secondsSize ?? "full") === requestedSecondsSize
                ? working : (await setSecondsSize(working, id, requestedSecondsSize, signal)).scene, controller.signal).then((next) => {
            if (controller.signal.aborted) return;
            onSceneChange((current) => current === scene ? next : current);
            setRequestedSecondsSize(undefined);
            setError(undefined);
        }).catch((failure) => {
            if (controller.signal.aborted) return;
            setRequestedSecondsSize(undefined);
            setError(failure instanceof Error ? failure.message : "The seconds size could not change.");
        });
        return () => controller.abort();
    }, [requestedSecondsSize, scene, elementId, elementIds, onSceneChange]);

    return (
        <SettingsGroup title="Time">
            <div className="clock-modes time-modes" role="group" aria-label="Time display" aria-disabled={multiple || undefined}>
                {clockModes.map((mode) => (
                    <button key={mode.source} type="button" aria-label={mode.name} disabled={multiple || requestedSecondsSize !== undefined}
                        aria-pressed={modeIsSelected(mode.source)}
                        onClick={() => {
                            if (modeIsSelected(mode.source)) return;
                            setError(undefined);
                            setRequested(mode.source);
                        }}>
                        {mode.label}
                    </button>
                ))}
            </div>
            {hasSeconds && (
                <label className="font-choice">
                    Seconds size
                    <select value={requestedSecondsSize ?? commonSize}
                        disabled={requested !== undefined || requestedSecondsSize !== undefined}
                        onChange={(event) => {
                            setError(undefined);
                            setRequestedSecondsSize(event.target.value as "full" | "half");
                        }}>
                        {!commonSize && <option value="" disabled>Mixed</option>}
                        <option value="full">Full size</option>
                        <option value="half">Half size</option>
                    </select>
                </label>
            )}
            {hasSecondsDisplay && multiple && (
                <div className="clock-modes" role="group" aria-label="Seconds display" aria-disabled="true">
                    <button type="button" disabled aria-pressed={selected.some((element) => element.source === "seconds")}>Digits</button>
                    <button type="button" disabled aria-pressed={selected.some((element) => element.source === "secondsRing")}>Outer ring</button>
                </div>
            )}
            {hasSecondsDisplay && !multiple && (
                <label className="font-choice">
                    Seconds display
                    <select value={requested ?? selected[0]?.source} disabled={requested !== undefined}
                        onChange={(event) => {
                            setError(undefined);
                            setRequested(event.target.value as "seconds" | "secondsRing");
                        }}>
                        <option value="seconds">Digits</option>
                        <option value="secondsRing">Outer ring</option>
                    </select>
                </label>
            )}
            {hasTickGeometry && (
                <div role="group" aria-label="Seconds tick geometry">
                    {([
                        { key: "ringTicksToCircumference", label: "Align tick tips to clearance" },
                        { key: "ringTicksStretchToCircumference", label: "Stretch ticks to clearance" },
                    ] as const).map(({ key, label }) => (
                        <button key={key} type="button" className="snap-button" aria-pressed={selected.every((element) => !!element[key])}
                            disabled={requested !== undefined}
                            onClick={() => onSceneChange({
                                ...scene,
                                elements: scene.elements.map((element) => selected.includes(element)
                                    ? { ...element, ringTicksToCircumference: false, ringTicksStretchToCircumference: false,
                                        [key]: !selected.every((item) => !!item[key]) }
                                    : element),
                            })}>
                            {label}
                        </button>
                    ))}
                </div>
            )}
            {(requested || requestedSecondsSize) && <p className="typography-status" role="status">Updating time…</p>}
            {error && <p className="typography-status" role="alert">{error}</p>}
        </SettingsGroup>
    );
}
