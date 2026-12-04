import type { Scene } from "../../shared/scene.ts";
import { activityName } from "./element-name.ts";
import { isSelectionLocked, setLayerLocks, type EditorLayout } from "./editor-layout.ts";
import { LockIcon } from "./ElementIcon.tsx";
import { LayerPanel } from "./LayerPanel.tsx";

export function ElementActionsPanel({ scene, layout, ids, onLayoutChange, onSceneChange, onAction, busy, label, groupAction, onManageGroup }: {
    scene: Scene;
    layout?: EditorLayout;
    label: string;
    ids: string[];
    groupAction?: string;
    onManageGroup?: () => void;
    onLayoutChange: (layout: EditorLayout) => void;
    onSceneChange: (scene: Scene) => void;
    onAction: (kind: "copy" | "delete") => void;
    busy: boolean;
}) {
    const locked = isSelectionLocked(ids, layout);
    const allLocked = ids.every((id) => layout?.lockedIds.includes(id));
    const multiselect = ids.length > 1;
    const noun = multiselect ? "selected elements" : "element";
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
                    onClick={() => onAction("copy")}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                        strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                        <rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V4H4v12h4" />
                    </svg>
                </button>
                <button type="button" className="element-action element-action-danger" disabled={busy || locked}
                    aria-label={`Delete ${noun}`} aria-keyshortcuts="Delete Backspace" data-tooltip={`Delete ${noun}`}
                    onClick={() => onAction("delete")}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                        strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                        <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
                    </svg>
                </button>
            </div>
        </div>
        <LayerPanel layout={layout} scene={scene} elementIds={ids} disabled={busy || locked} onSceneChange={onSceneChange} />
    </section>;
}
