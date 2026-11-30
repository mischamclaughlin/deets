import { SettingsGroup } from "./SettingsGroup.tsx";
import { isSelectionLocked, type EditorLayout } from "./editor-layout.ts";
import { SliderValue } from "./SliderValue.tsx";
import { useEffect, useId, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Scene } from "../../shared/scene.ts";
import { previewWatch, setActivityGraph } from "./api.ts";
import { activityParts, libraryEntries } from "./library-catalogue.ts";
import { activityGapBounds, activityLayout, arrangeActivity, type IconPosition } from "./activity-layout.ts";

function GapInput({ gap, bounds, disabled, invalid, onCommit }: {
    gap: number; bounds: ReturnType<typeof activityGapBounds>; disabled: boolean; invalid: boolean; onCommit: (gap: number) => void;
}) {
    const id = useId();
    const [draft, setDraft] = useState(gap);
    const { min, max } = bounds ?? { min: gap, max: gap };
    const unavailable = !bounds || (min === max && gap === min);
    const limits = { min, max, disabled: disabled || unavailable };
    const rangeValue = Math.max(min, Math.min(max, draft));
    const commit = () => { if (draft !== gap && draft === rangeValue) onCommit(draft); };
    return <div className="typography-control">
        <div className="control-heading">
            <label htmlFor={id}>Icon–data gap</label>
            <SliderValue label="Icon–data gap" value={draft} {...limits}
                onChange={(value) => { setDraft(value); if (value !== gap) onCommit(value); }} />
        </div>
        <input id={id} type="range" {...limits} step={1} value={rangeValue}
            aria-invalid={invalid || undefined} aria-valuetext={`${rangeValue} pixels`}
            data-tooltip={bounds ? undefined : "There is no room to centre the icon on this side of the data."}
            onChange={(event) => setDraft(Number(event.target.value))}
            onPointerUp={commit} onPointerCancel={() => setDraft(gap)} onBlur={commit}
            onKeyUp={(event) => {
                if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key)) commit();
            }} />
    </div>;
}

type Change = { kind: "graph" | "movement"; enabled: boolean }
    | { kind: "layout"; position: IconPosition; gap: number };

export function ActivitySettingsPanel({ scene, layout: editorLayout, elementId, onSceneChange, onSelect }: {
    scene: Scene;
    layout?: EditorLayout;
    elementId: string;
    onSceneChange: Dispatch<SetStateAction<Scene>>;
    onSelect: (id: string) => void;
}) {
    const selected = scene.elements.find((item) => item.id === elementId);
    const activity = selected?.activityId ? scene.elements.find((item) => item.id === selected.activityId)
        : selected && activityParts[selected.source as keyof typeof activityParts] ? selected : undefined;
    const parts = activity ? activityParts[activity.source as keyof typeof activityParts] : undefined;
    const companions = scene.elements.filter((item) => item.activityId === activity?.id);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const request = useRef<AbortController | undefined>(undefined);
    const latest = useRef({ scene, editorLayout });
    const latestSelection = useRef(elementId);
    useLayoutEffect(() => { latest.current = { scene, editorLayout }; latestSelection.current = elementId; }, [scene, editorLayout, elementId]);
    useEffect(() => () => request.current?.abort(), []);
    if (!activity || !parts) return null;
    const locked = isSelectionLocked([activity.id, ...companions.map((item) => item.id)], editorLayout);
    const hasGraph = companions.some((item) => item.source === parts.graph);
    const layout = activityLayout(scene, activity.id);
    async function change(change: Change) {
        if (request.current || !activity || locked) return;
        const snapshot = scene;
        const controller = new AbortController();
        request.current = controller;
        setBusy(true);
        setError(undefined);
        try {
            const mapping = await (change.kind === "graph" ? setActivityGraph(snapshot, activity.id, change.enabled, controller.signal)
                : previewWatch(change.kind === "layout" ? arrangeActivity(snapshot, activity.id, change.position, change.gap)
                    : { ...snapshot, elements: snapshot.elements.map((item) => item.id === activity.id ? { ...item, moveTogether: change.enabled } : item) }, false, controller.signal));
            if (controller.signal.aborted) return;
            if (latest.current.scene !== snapshot || latest.current.editorLayout !== editorLayout) throw new Error("The canvas changed. Try that setting again.");
            onSceneChange((current) => current === snapshot ? mapping.scene : current);
            if (latestSelection.current === elementId && !mapping.scene.elements.some((item) => item.id === elementId)) onSelect(activity.id);
        } catch (failure) {
            if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "The element could not be updated.");
        } finally {
            if (request.current === controller) { request.current = undefined; setBusy(false); }
        }
    }
    return <SettingsGroup title={`${libraryEntries.find((entry) => entry.source === activity.source)?.label ?? "Activity"} settings`} contentClassName="activity-settings">
        <label className="guide-toggle" data-tooltip={parts.graph ? "The graph always moves independently." : undefined}>
            <input type="checkbox" checked={activity.moveTogether !== false} disabled={busy || locked || !layout}
            onChange={(event) => void change({ kind: "movement", enabled: event.target.checked })} />Move icon and data together</label>
        {layout && <>
            <label className="font-choice">Icon position
                <select value={layout.position} disabled={busy || locked} onChange={(event) => void change({
                    kind: "layout", position: event.target.value as IconPosition, gap: layout.gap,
                })}>
                    <option value="above">Above data</option>
                    <option value="below">Below data</option>
                </select>
            </label>
            <GapInput key={`${activity.id}-${layout.position}-${layout.gap}`} gap={layout.gap}
                bounds={activityGapBounds(scene, layout)}
                disabled={busy || locked} invalid={error !== undefined}
                onCommit={(gap) => void change({ kind: "layout", position: layout.position, gap })} />
        </>}
        {parts.graph && <label className="guide-toggle"><input type="checkbox" checked={hasGraph} disabled={busy || locked}
            onChange={(event) => void change({ kind: "graph", enabled: event.target.checked })} />{parts.graphLabel ?? "Weekly graph"}</label>}
        {busy && <p className="typography-status" role="status">Updating element…</p>}
        {error && <p className="typography-status" role="alert">{error}</p>}
    </SettingsGroup>;
}
