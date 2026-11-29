import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Scene } from '../../shared/scene.ts';
import type { DesignDocument } from './design-file.ts';
import { mapWatch } from './api.ts';
import { linkedElementIds, movementLayout, setLayerLocks, type EditorLayout, type ElementGroup } from './editor-layout.ts';
import { arrangeGroupMembers, arrangeLayers, GROUP_SPACING_GAP, type GroupArrangementOptions } from './layout-geometry.ts';
import { layoutActions } from './layout-actions.ts';
import { LockIcon } from './ElementIcon.tsx';
import { SettingsGroup } from './SettingsGroup.tsx';
import './LayoutPanel.css';

export function LayoutPanel({ scene, layout, ids, group, options, onOptionsChange, onDocumentChange, onManageGroup }: {
    scene: Scene; layout?: EditorLayout; ids: string[]; group?: ElementGroup;
    options: Required<GroupArrangementOptions>;
    onOptionsChange: Dispatch<SetStateAction<Required<GroupArrangementOptions>>>;
    onDocumentChange: Dispatch<SetStateAction<DesignDocument>>;
    onManageGroup: () => void;
}) {
    const [busy, setBusy] = useState(false);
    const [feedback, setFeedback] = useState<{ scene: Scene; layout?: EditorLayout; text: string; error?: boolean }>();
    const request = useRef<AbortController | undefined>(undefined);
    useEffect(() => () => request.current?.abort(), []);
    const allLocked = ids.every((id) => layout?.lockedIds.includes(id));
    const wholeGroup = group?.elementIds.length === ids.length ? group : undefined;
    const hasLinkedParts = wholeGroup?.elementIds.some((id) => linkedElementIds(scene, id).length > 1);

    const plans = useMemo(() => {
        const movement = movementLayout(layout, ids);
        return layoutActions.map((control) => {
            try {
                const next = wholeGroup ? arrangeGroupMembers(scene, layout, wholeGroup.id, control.action, options)
                    : arrangeLayers(scene, ids, control.action, movement);
                return { ...control, next, reason: undefined };
            } catch (failure) {
                return { ...control, next: undefined, reason: failure instanceof Error ? failure.message : 'These layers cannot be arranged.' };
            }
        });
    }, [scene, layout, ids, wholeGroup, options]);

    async function apply(next: Scene) {
        if (request.current) return;
        if (next.elements.every((element, index) => element.x === scene.elements[index].x && element.y === scene.elements[index].y)) {
            setFeedback({ scene, layout, text: 'Already in this arrangement.' });
            return;
        }
        const controller = new AbortController();
        request.current = controller;
        setBusy(true);
        setFeedback(undefined);
        try {
            const mapped = await mapWatch(next, false, controller.signal);
            if (controller.signal.aborted) return;
            onDocumentChange((document) => document.scene === scene && document.layout === layout
                ? { ...document, scene: mapped.scene } : document);
            setFeedback({ scene: mapped.scene, text: 'Arrangement updated.' });
        } catch (failure) {
            if (!controller.signal.aborted) setFeedback({ scene, layout, error: true,
                text: failure instanceof Error ? failure.message : 'The layers could not be arranged.' });
        } finally {
            if (request.current === controller) { request.current = undefined; setBusy(false); }
        }
    }
    function actionButton(plan: typeof plans[number]) {
        const { action, label, path, reason, next } = plan;
        return <button key={action} type="button" className="arrange-button" aria-label={label}
            aria-disabled={!!reason || busy} data-tooltip={reason ?? label} data-tooltip-trigger={reason ? true : undefined}
            onClick={() => { if (next && !busy) void apply(next); }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
            {action === 'distributeX' && 'Horizontal'}{action === 'distributeY' && 'Vertical'}
        </button>;
    }
    function changeOption(change: Partial<GroupArrangementOptions>) {
        setFeedback(undefined);
        onOptionsChange((current) => ({ ...current, ...change }));
    }
    const groupAction = group ? 'Group settings' : 'Group…';
    return <>
        <header className="selection-heading multi-selection-heading">
            <div className="selection-heading-row">
                <h2 tabIndex={-1}>{wholeGroup?.name ?? `${ids.length} elements`}</h2>
                <div className="element-actions" role="group" aria-label="Selection actions">
                    <button type="button" className="group-shortcut" data-tooltip={group ? 'Edit group name and membership' : 'Group selected elements'}
                        onClick={onManageGroup}>{groupAction}</button>
                    <button type="button" className="element-action" aria-label="Lock selection" aria-pressed={allLocked}
                        disabled={busy} data-tooltip={allLocked ? 'Unlock selection' : 'Lock selection'}
                        onClick={() => onDocumentChange((document) => document.scene === scene && document.layout === layout
                            ? { ...document, layout: setLayerLocks(layout, ids, !allLocked) } : document)}>
                        <LockIcon locked={allLocked} size={15} />
                    </button>
                </div>
            </div>
        </header>
        <SettingsGroup title={wholeGroup ? 'Arrange members' : 'Arrange selection'} meta={wholeGroup ? String(ids.length) : undefined}
            contentClassName="arrange-panel" busy={busy}>
            <div className="arrange-row" role="group" aria-label="Align">
                <span className="arrange-label">Align</span>
                <div className="arrange-axes">
                    <div className="arrange-strip">{plans.slice(0, 3).map(actionButton)}</div>
                    <div className="arrange-strip">{plans.slice(3, 6).map(actionButton)}</div>
                </div>
            </div>
            <div className="arrange-row" role="group" aria-label="Distribute">
                <span className="arrange-label">Distribute</span>
                <div className="arrange-strip">{plans.slice(6).map(actionButton)}</div>
            </div>
            {wholeGroup && <details className="arrange-options">
                <summary className="sidebar-disclosure">Arrangement options</summary>
                <div className="arrange-option-fields">
                    <label className="group-field">Spacing
                        <select aria-label="Group spacing mode" value={options.spacing} disabled={busy}
                            onChange={(event) => changeOption({ spacing: event.target.value === 'gaps' ? 'gaps' : 'centres' })}>
                            <option value="gaps">Equal gaps</option><option value="centres">Equal centres</option>
                        </select>
                    </label>
                    <label className="guide-toggle" data-tooltip={`Allow the bounds to grow to leave at least ${GROUP_SPACING_GAP} px between items.`}>
                        <input type="checkbox" checked={options.expandToFit} disabled={busy}
                            onChange={(event) => changeOption({ expandToFit: event.target.checked })} />Expand to fit
                    </label>
                    {hasLinkedParts && <label className="guide-toggle">
                        <input type="checkbox" checked={options.keepLinkedParts} disabled={busy}
                            onChange={(event) => changeOption({ keepLinkedParts: event.target.checked })} />Keep linked parts together
                    </label>}
                </div>
            </details>}
            {feedback && feedback.scene === scene && (!feedback.layout || feedback.layout === layout) &&
                <p className="typography-status" role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
        </SettingsGroup>
    </>;
}
