import { SettingsGroup } from "./SettingsGroup.tsx";
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Scene } from '../../shared/scene.ts';
import type { DesignDocument } from './design-file.ts';
import { mapWatch } from './api.ts';
import { movementLayout, linkedElementIds, setLayerLocks, type EditorLayout } from './editor-layout.ts';
import { arrangeLayers, type LayoutAction } from './layout-geometry.ts';
import { layoutActions } from './layout-actions.ts';
import './LayoutPanel.css';

/** Editing metadata and native geometry publish together as one undoable document. */
export function LayoutPanel({ scene, layout, ids, onDocumentChange }: {
    scene: Scene; layout?: EditorLayout; ids: string[];
    onDocumentChange: Dispatch<SetStateAction<DesignDocument>>;
}) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const request = useRef<AbortController | undefined>(undefined);
    const latest = useRef({ scene, layout });
    useLayoutEffect(() => { latest.current = { scene, layout }; }, [scene, layout]);
    useEffect(() => () => request.current?.abort(), []);
    const movement = movementLayout(layout, ids);
    const allLocked = ids.length > 0 && ids.every((id) => layout?.lockedIds.includes(id));
    const movingSets = ids.map((id) => linkedElementIds(scene, id, movement));
    const anyLocked = movingSets.some((members) => members.some((id) => layout?.lockedIds.includes(id)));
    const units = new Set(movingSets.map((members) => members.toSorted().join("|"))).size;

    function metadata(change: () => EditorLayout) {
        try {
            const next = change();
            onDocumentChange((document) => document.scene === scene && document.layout === layout ? { ...document, layout: next } : document);
            setError('');
        } catch (failure) { setError(failure instanceof Error ? failure.message : 'The layers could not be changed.'); }
    }
    async function geometry(action: LayoutAction) {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setBusy(true); setError('');
        try {
            const next = arrangeLayers(scene, ids, action, movement);
            const mapped = await mapWatch(next, false, controller.signal);
            if (controller.signal.aborted) return;
            if (latest.current.scene !== scene || latest.current.layout !== layout) throw new Error('The design changed. Try arranging the layers again.');
            onDocumentChange((document) => document.scene === scene && document.layout === layout
                ? { ...document, scene: mapped.scene } : document);
        } catch (failure) {
            if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'The layers could not be arranged.');
        } finally { if (request.current === controller) { request.current = undefined; setBusy(false); } }
    }
    return <SettingsGroup title="Layout" contentClassName="layout-panel" busy={busy}>
        <div className="section-heading layout-heading">
            <button type="button" disabled={busy || !ids.length} data-tooltip="Locked layers stay fixed when dragging, nudging or arranging." onClick={() => metadata(() => setLayerLocks(layout, ids, !allLocked))}>{allLocked ? 'Unlock selection' : 'Lock selection'}</button>
        </div>
        {units > 1 && (
            <div className="layout-alignment" role="group" aria-label="Align and distribute layers">
                {layoutActions.map(([action, label]) => <button key={action} type="button" disabled={busy || anyLocked || units < (action.startsWith('distribute') ? 3 : 2)} onClick={() => void geometry(action)}>{label}</button>)}
            </div>
        )}
        {error && <p className="typography-status" role="alert">{error}</p>}
    </SettingsGroup>;
}
