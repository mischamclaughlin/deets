import { SettingsGroup } from "./SettingsGroup.tsx";
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { devices, isEditableTextSource, type Scene } from '../../shared/scene.ts';
import { applyBatchGeometry, batchMovement, type BoxField, type BoxScope } from './batch-geometry.ts';
import type { DesignDocument } from './design-file.ts';
import { SliderValue } from './SliderValue.tsx';
import './BatchBoxPanel.css';
import './TextAlignmentControls.css';
import { fitElementBox } from './api.ts';
import { stageSelectionEdit } from './selection-edit.ts';
import { isSelectionLocked, type EditorLayout } from './editor-layout.ts';

const fields = ['x', 'y', 'width', 'height'] as const;
const fieldLabel = (field: BoxField) => field === 'x' || field === 'y' ? field.toUpperCase() : field === 'width' ? 'Width' : 'Height';

export function BatchBoxPanel({ scene, layout, ids, onDocumentChange }: {
    scene: Scene;
    layout?: EditorLayout;
    ids: string[];
    onDocumentChange: Dispatch<SetStateAction<DesignDocument>>;
}) {
    const request = useRef<AbortController | undefined>(undefined);
    const latestScene = useRef(scene);
    const latestLayout = useRef(layout);
    useLayoutEffect(() => { latestScene.current = scene; latestLayout.current = layout; }, [scene, layout]);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [error, setError] = useState(false);
    const [scope, setScope] = useState<BoxScope>('together');
    useEffect(() => () => request.current?.abort(), []);
    const selected = scene.elements.filter((element) => ids.includes(element.id));
    const size = devices[scene.device];
    const together = scope === 'together';
    const { bounds, unavailable } = batchMovement(scene, ids, layout);
    const locked = isSelectionLocked(ids, layout);
    const restriction = locked ? 'Unlock the selected layers to edit their boxes.' : together ? unavailable : undefined;
    const canFit = selected.length > 0 && selected.every(({ source }) => isEditableTextSource(source) && source !== 'secondsRing');

    async function apply(change: { field: BoxField; value: number } | { field: 'fit' }) {
        const { field } = change;
        const moveTogether = together && (field === 'x' || field === 'y');
        if (request.current || locked || (moveTogether && unavailable)) return;
        const controller = new AbortController();
        request.current = controller;
        setBusy(true);
        setError(false);
        setMessage(field === 'fit' ? 'Fitting to content…' : `Applying ${fieldLabel(field)}…`);
        try {
            const next = field === 'fit' ? await stageSelectionEdit(scene, ids,
                async (working, id, signal) => (await fitElementBox(working, id, signal)).scene, controller.signal)
                : await applyBatchGeometry(scene, ids, field, change.value, controller.signal, { scope: moveTogether ? 'together' : 'each', layout });
            if (controller.signal.aborted) return;
            if (latestScene.current !== scene || latestLayout.current !== layout) throw new Error('The canvas changed while applying these values. Try again.');
            onDocumentChange((current) => current.scene === scene && current.layout === layout
                ? { ...current, scene: next } : current);
            setMessage('');
        } catch (failure) {
            if (controller.signal.aborted) return;
            setError(true);
            setMessage(failure instanceof Error ? failure.message : 'The selected elements could not be changed.');
        } finally {
            if (request.current === controller) { request.current = undefined; setBusy(false); }
        }
    }

    return <SettingsGroup title="Position and size" meta="px" contentClassName="batch-box-panel" busy={busy}
        tooltip={together ? 'X and Y move the selection and its linked parts. Width and height apply to each layer.' : 'Each value applies to every selected layer.'}>
        <div className="batch-box-scope text-alignment-options" role="group" aria-label="Edit position and size">
            {(['together', 'each'] as const).map((choice) =>
                <button key={choice} type="button" aria-pressed={scope === choice} disabled={busy}
                    onClick={() => { setScope(choice); setMessage(''); }}>
                    {choice === 'together' ? 'Together' : 'Each layer'}
                </button>)}
        </div>
        <div className="batch-box-fields">
            {fields.map((field) => {
                const collective = together && (field === 'x' || field === 'y');
                const value = selected[0]?.[field];
                const shared = selected.every((element) => element[field] === value) ? value : undefined;
                return <label key={`${scope}-${field}`}>{fieldLabel(field)}
                    <SliderValue label={`${collective ? 'Selection' : 'Each layer'} ${fieldLabel(field)}`}
                        value={collective ? bounds?.[field] : shared} min={field === 'x' || field === 'y' ? 0 : 1}
                        max={field === 'x' || field === 'y' ? size - 1 : size} disabled={busy || !selected.length || locked || (collective && !!unavailable)}
                        onChange={(value) => void apply({ field, value })} />
                </label>;
            })}
        </div>
        {together && bounds && <div className="batch-box-size"><span>Selection size</span>
            <span>{bounds.width} × {bounds.height} px</span></div>}
        {canFit && <div className="element-box-actions">
            <button type="button" disabled={busy || locked} onClick={() => void apply({ field: 'fit' })}>Fit to content</button>
        </div>}
        {restriction && <p className="batch-box-restriction">{restriction}</p>}
        {message && <p className="typography-status" role={error ? 'alert' : 'status'}>{message}</p>}
    </SettingsGroup>;
}
