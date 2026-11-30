import { useEffect, useState } from "react";
import type { Scene } from "../../shared/scene.ts";
import { activityName } from "./element-name.ts";
import { copyElement, deleteElement } from "./api.ts";
import { isSelectionLocked, setLayerLocks, type EditorLayout } from "./editor-layout.ts";
import { LockIcon } from "./ElementIcon.tsx";
import { stageSelectionEdit } from "./selection-edit.ts";
import { LayerPanel } from "./LayerPanel.tsx";

export function ElementActionsPanel({ scene, layout, ids, onLayoutChange, onSceneChange, onSelect, label, groupAction, onManageGroup }: {
    scene: Scene;
    layout?: EditorLayout;
    label: string;
    ids: string[];
    groupAction?: string;
    onManageGroup?: () => void;
    onLayoutChange: (layout: EditorLayout) => void;
    onSceneChange: (scene: Scene) => void;
    onSelect: (ids: string[]) => void;
}) {
    const [action, setAction] = useState<{ kind: "copy" | "delete"; base: Scene; layout?: EditorLayout }>();
    const [error, setError] = useState<string>();
    const locked = isSelectionLocked(ids, layout);
    const allLocked = ids.every((id) => layout?.lockedIds.includes(id));
    const multiselect = ids.length > 1;
    const noun = multiselect ? "selected elements" : "element";
    useEffect(() => {
        if (action?.base !== scene || action.layout !== layout || (action.kind === "delete" && locked)) return;
        const controller = new AbortController();
        const update = action.kind === "copy" ? copyElement : deleteElement;
        void stageSelectionEdit(scene, ids, async (working, id, signal) => (await update(working, id, signal)).scene, controller.signal)
            .then((next) => {
                if (controller.signal.aborted) return;
                const index = scene.elements.findIndex((element) => ids.includes(element.id));
                const selected = action.kind === "copy"
                    ? next.elements.filter((element) => !scene.elements.some((original) => original.id === element.id)).map((element) => element.id)
                    : [next.elements[Math.min(index, next.elements.length - 1)]?.id].filter((id): id is string => id !== undefined);
                onSceneChange(next);
                onSelect(selected);
                setAction(undefined);
                setError(undefined);
            }).catch((failure) => {
                if (controller.signal.aborted) return;
                setAction(undefined);
                setError(failure instanceof Error ? failure.message : "The selected elements could not be changed.");
            });
        return () => controller.abort();
    }, [action, scene, layout, ids, locked, onSceneChange, onSelect]);
    const busy = action?.base === scene && action.layout === layout;
    function start(kind: "copy" | "delete") {
        setError(undefined);
        setAction({ kind, base: scene, layout });
    }
    return <section className={multiselect ? "selection-heading multi-selection-heading" : "selection-heading"} aria-labelledby="element-actions-heading">
        <div className="selection-heading-row">
            <h2 id="element-actions-heading" tabIndex={-1}>{multiselect ? label : activityName(scene, ids[0]) ?? label}</h2>
            <div className="element-actions" role="group" aria-label={multiselect ? "Selection actions" : "Element actions"} aria-busy={busy}>
                {groupAction && <button type="button" className="group-shortcut" onClick={onManageGroup}>{groupAction}</button>}
                <button type="button" className="element-action" disabled={busy}
                    aria-label={multiselect ? "Lock selection" : "Lock element"} aria-pressed={allLocked}
                    data-tooltip={`${allLocked ? "Unlock" : "Lock"} ${noun}`}
                    onClick={() => onLayoutChange(setLayerLocks(layout, ids, !allLocked))}>
                    <LockIcon locked={allLocked} size={16} />
                </button>
                <button type="button" className="element-action" disabled={busy || scene.elements.length + ids.length > 40}
                    aria-label={`Duplicate ${noun}`} data-tooltip={`Duplicate ${noun}`}
                    onClick={() => start("copy")}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                        strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                        <rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V4H4v12h4" />
                    </svg>
                </button>
                <button type="button" className="element-action element-action-danger" disabled={busy || locked}
                    aria-label={`Delete ${noun}`} data-tooltip={`Delete ${noun}`}
                    onClick={() => start("delete")}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                        strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                        <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
                    </svg>
                </button>
            </div>
        </div>
        <LayerPanel layout={layout} scene={scene} elementIds={ids} disabled={busy || locked} onSceneChange={onSceneChange} />
        {error && <p className="typography-status" role="alert">{error}</p>}
    </section>;
}
