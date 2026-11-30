import { SettingsGroup } from "./SettingsGroup.tsx";
import { isSelectionLocked, type EditorLayout } from "./editor-layout.ts";
import { SliderValue } from "./SliderValue.tsx";
import { useEffect, useId, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Scene } from "../../shared/scene.ts";
import { previewWatch, setActivityGraph } from "./api.ts";
import { activityParts, libraryEntries, type LibrarySource } from "./library-catalogue.ts";
import { stageSelectionEdit } from "./selection-edit.ts";
import { commonValue } from "./selection-values.ts";
import { activityGapBounds, activityLayout, arrangeActivity, type IconPosition } from "./activity-layout.ts";

function GapInput({ gap, bounds, disabled, invalid, onCommit }: {
    gap: number | undefined; bounds: ReturnType<typeof activityGapBounds>; disabled: boolean; invalid: boolean; onCommit: (gap: number) => void;
}) {
    const id = useId();
    const [draft, setDraft] = useState(gap);
    const { min, max } = bounds ?? { min: gap ?? 0, max: gap ?? 0 };
    const unavailable = !bounds || (min === max && gap === min);
    const limits = { min, max, disabled: disabled || unavailable };
    const rangeValue = Math.max(min, Math.min(max, draft ?? min));
    const commit = () => { if (draft !== undefined && draft !== gap && draft === rangeValue) onCommit(draft); };
    return <div className="typography-control">
        <div className="control-heading">
            <label htmlFor={id}>Icon–data gap</label>
            <SliderValue label="Icon–data gap" value={draft} {...limits}
                onChange={(value) => { setDraft(value); if (value !== gap) onCommit(value); }} />
        </div>
        <input id={id} type="range" {...limits} step={1} value={rangeValue}
            aria-invalid={invalid || undefined} aria-valuetext={draft === undefined ? "Mixed" : `${rangeValue} pixels`}
            data-tooltip={bounds ? undefined : "There is no room to centre the icon on this side of the data."}
            onChange={(event) => setDraft(Number(event.target.value))}
            onPointerUp={commit} onPointerCancel={() => setDraft(gap)} onBlur={commit}
            onKeyUp={(event) => {
                if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key)) commit();
            }} />
    </div>;
}

type Change = { kind: "graph" | "movement"; enabled: boolean }
    | { kind: "position"; position: IconPosition } | { kind: "gap"; gap: number };

export function ActivitySettingsPanel({ scene, layout: editorLayout, elementId, elementIds, onSceneChange, onSelect, onSelectElements }: {
    scene: Scene;
    layout?: EditorLayout;
    elementId: string;
    elementIds?: readonly string[];
    onSceneChange: Dispatch<SetStateAction<Scene>>;
    onSelect: (id: string) => void;
    onSelectElements?: (ids: string[]) => void;
}) {
    const selectedIds = elementIds ?? [elementId];
    const roots = new Map<string, string>();
    const activities = selectedIds.flatMap((id) => {
        const selected = scene.elements.find((item) => item.id === id);
        const activity = selected?.activityId ? scene.elements.find((item) => item.id === selected.activityId) : selected;
        const parts = activity && activityParts[activity.source as LibrarySource];
        if (!activity || !parts) return [];
        roots.set(id, activity.id);
        return [{ activity, parts }];
    }).filter(({ activity }, index, all) => all.findIndex((item) => item.activity.id === activity.id) === index);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const request = useRef<AbortController | undefined>(undefined);
    const latest = useRef({ scene, editorLayout, selection: elementIds, elementId });
    useLayoutEffect(() => {
        latest.current = { scene, editorLayout, selection: elementIds, elementId };
    }, [scene, editorLayout, elementIds, elementId]);
    useEffect(() => () => request.current?.abort(), []);
    if (!activities.length || roots.size !== selectedIds.length) return null;

    const activityIds = activities.map(({ activity }) => activity.id);
    const affected = scene.elements.filter((element) => activityIds.includes(element.id) ||
        (element.activityId && activityIds.includes(element.activityId)));
    const locked = isSelectionLocked(affected.map(({ id }) => id), editorLayout);
    const arrangements = activities.map(({ activity }) => activityLayout(scene, activity.id));
    const allPaired = arrangements.every((arrangement) => arrangement !== undefined);
    const position = commonValue(arrangements.map((arrangement) => arrangement?.position));
    const gap = commonValue(arrangements.map((arrangement) => arrangement?.gap));
    const ranges = arrangements.map((arrangement) => arrangement && activityGapBounds(scene, arrangement));
    const min = Math.max(...ranges.map((range) => range?.min ?? Infinity));
    const max = Math.min(...ranges.map((range) => range?.max ?? -Infinity));
    const bounds = min <= max ? { min, max } : undefined;
    const moveTogether = commonValue(activities.map(({ activity }) => activity.moveTogether !== false));
    const supportsGraph = activities.every(({ parts }) => parts.graph !== undefined);
    const hasGraph = commonValue(activities.map(({ activity, parts }) =>
        affected.some((element) => element.activityId === activity.id && element.source === parts.graph)));
    const graphLabel = commonValue(activities.map(({ parts }) => parts.graphLabel ?? "Weekly graph")) ?? "Activity graph";
    const source = commonValue(activities.map(({ activity }) => activity.source));
    const activityLabel = libraryEntries.find((entry) => entry.source === source)?.label ?? "Activity";

    async function change(change: Change) {
        if (request.current || locked) return;
        const controller = new AbortController();
        request.current = controller;
        setBusy(true);
        setError(undefined);
        try {
            const signal = controller.signal;
            let next: Scene;
            if (change.kind === "graph") {
                next = await stageSelectionEdit(scene, activityIds, async (working, id) =>
                    (await setActivityGraph(working, id, change.enabled, signal)).scene, signal);
            } else {
                let draft = scene;
                if (change.kind === "movement") {
                    draft = { ...scene, elements: scene.elements.map((item) => activityIds.includes(item.id)
                        ? { ...item, moveTogether: change.enabled } : item) };
                } else {
                    for (const arrangement of arrangements) {
                        if (!arrangement) throw new Error("Choose activity data with a linked icon.");
                        draft = arrangeActivity(draft, arrangement.value.id,
                            change.kind === "position" ? change.position : arrangement.position,
                            change.kind === "gap" ? change.gap : arrangement.gap);
                    }
                }
                next = (await previewWatch(draft, false, signal)).scene;
            }
            if (signal.aborted) return;
            const current = latest.current;
            if (current.scene !== scene || current.editorLayout !== editorLayout ||
                current.selection !== elementIds || current.elementId !== elementId)
                throw new Error("The canvas changed. Try that setting again.");
            onSceneChange((current) => current === scene ? next : current);
            const remaining = new Set(next.elements.map(({ id }) => id));
            if (selectedIds.some((id) => !remaining.has(id))) {
                const ids = [...new Set(selectedIds.map((id) => remaining.has(id) ? id : roots.get(id)!))];
                if (selectedIds.length === 1) onSelect(ids[0]);
                else onSelectElements?.(ids);
            }
        } catch (failure) {
            if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "The element could not be updated.");
        } finally {
            if (request.current === controller) { request.current = undefined; setBusy(false); }
        }
    }

    return <SettingsGroup title={`${activityLabel} settings`} contentClassName="activity-settings">
        <label className="guide-toggle" data-tooltip={supportsGraph ? "The graph always moves independently." : undefined}>
            <input type="checkbox" checked={moveTogether ?? false} disabled={busy || locked || !allPaired}
                ref={(control) => { if (control) control.indeterminate = moveTogether === undefined; }}
                onChange={(event) => void change({ kind: "movement", enabled: event.target.checked })} />Move icon and data together</label>
        {allPaired && <>
            <label className="font-choice">Icon position
                <select value={position ?? ""} disabled={busy || locked} onChange={(event) => void change({
                    kind: "position", position: event.target.value as IconPosition,
                })}>
                    {position === undefined && <option value="" disabled>Mixed</option>}
                    <option value="above">Above data</option>
                    <option value="below">Below data</option>
                </select>
            </label>
            <GapInput key={arrangements.map((item) => `${item?.value.id}-${item?.position}-${item?.gap}`).join("|")}
                gap={gap} bounds={bounds} disabled={busy || locked} invalid={error !== undefined}
                onCommit={(gap) => void change({ kind: "gap", gap })} />
        </>}
        {supportsGraph && <label className="guide-toggle"><input type="checkbox" checked={hasGraph ?? false} disabled={busy || locked}
            ref={(control) => { if (control) control.indeterminate = hasGraph === undefined; }}
            onChange={(event) => void change({ kind: "graph", enabled: event.target.checked })} />{graphLabel}</label>}
        {busy && <p className="typography-status" role="status">Updating element…</p>}
        {error && <p className="typography-status" role="alert">{error}</p>}
    </SettingsGroup>;
}
