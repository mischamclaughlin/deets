import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Scene } from '../../shared/scene.ts';
import type { DesignDocument } from './design-file.ts';
import type { GridAreaBox } from './grid-area.ts';
import { mapWatch } from './api.ts';
import { linkedElementIds, movementLayout, setLayerLocks, type EditorLayout, type ElementGroup } from './editor-layout.ts';
import { arrangeGroupMembers, arrangeLayers, groupBounds, spacingModes, type GroupArrangementOptions,
    type LayoutAction, type SpacingMode } from './layout-geometry.ts';
import { layoutActions } from './layout-actions.ts';
import { LockIcon } from './ElementIcon.tsx';
import { SettingsGroup } from './SettingsGroup.tsx';
import { SpacingControls } from './SpacingControls.tsx';
import './LayoutPanel.css';

function selectionGeometry(scene: Scene, ids: readonly string[]): string {
    const included = new Set(ids);
    const members = scene.elements.filter((element) => included.has(element.id))
        .sort((left, right) => left.id.localeCompare(right.id));
    return JSON.stringify([scene.device, members.map(({ id, x, y, width, height }) => [id, x, y, width, height])]);
}

export function LayoutPanel({ scene, layout, ids, group, options, onOptionsChange, onDocumentChange, onManageGroup }: {
    scene: Scene; layout?: EditorLayout; ids: string[]; group?: ElementGroup;
    options: GroupArrangementOptions;
    onOptionsChange: Dispatch<SetStateAction<GroupArrangementOptions>>;
    onDocumentChange: Dispatch<SetStateAction<DesignDocument>>;
    onManageGroup: () => void;
}) {
    const [busy, setBusy] = useState(false);
    const [feedback, setFeedback] = useState<{ scene: Scene; layout?: EditorLayout; text: string; error?: boolean }>();
    const [target, setTarget] = useState<{ geometry: string; box: GridAreaBox }>();
    const request = useRef<AbortController | undefined>(undefined);
    useEffect(() => () => request.current?.abort(), []);
    const allLocked = ids.every((id) => layout?.lockedIds.includes(id));
    const wholeGroup = group?.elementIds.length === ids.length && ids.every((id) => group.elementIds.includes(id)) ? group : undefined;
    const movement = useMemo(() => movementLayout(layout, ids), [layout, ids]);
    const members = wholeGroup?.elementIds ?? ids.flatMap((id) => linkedElementIds(scene, id, movement));
    const geometry = selectionGeometry(scene, members);
    // Only a spacing command can carry the target forward across a geometry change.
    if (target && target.geometry !== geometry) setTarget(undefined);
    const bounds = target?.geometry === geometry ? target.box : groupBounds(scene, members);
    const maxGap = bounds?.[options.axis === 'row' ? 'width' : 'height'] ?? 0;

    const plans = useMemo(() => {
        function plan(action: LayoutAction, spacing?: SpacingMode) {
            try {
                const settings = spacing ? { spacing, gap: options.gap, selectionBounds: bounds } : undefined;
                const next = wholeGroup ? arrangeGroupMembers(scene, layout, wholeGroup.id, action, settings)
                    : arrangeLayers(scene, ids, action, movement, settings);
                return { next, reason: undefined };
            } catch (failure) {
                return { next: undefined, reason: failure instanceof Error ? failure.message : 'These layers cannot be arranged.' };
            }
        }
        const direction = options.axis === 'row' ? 'distributeX' : 'distributeY';
        return {
            alignment: layoutActions.map((control) => ({ ...control, ...plan(control.action) })),
            spacing: Object.fromEntries(spacingModes.map((mode) => [mode, plan(direction, mode)])) as Record<SpacingMode, ReturnType<typeof plan>>,
        };
    }, [scene, layout, ids, movement, wholeGroup, options.axis, options.gap, bounds]);

    async function apply(next: Scene, spacingTarget?: GridAreaBox) {
        if (request.current) return;
        if (next.elements.every((element, index) => {
            const previous = scene.elements[index];
            return element.x === previous.x && element.y === previous.y && element.width === previous.width
                && element.height === previous.height && element.boxSizing === previous.boxSizing;
        })) {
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
            let accepted = false;
            onDocumentChange((document) => {
                if (document.scene !== scene || document.layout !== layout) return document;
                accepted = true;
                return { ...document, scene: mapped.scene };
            });
            if (!accepted) return;
            if (spacingTarget) setTarget({ geometry: selectionGeometry(mapped.scene, members), box: spacingTarget });
            setFeedback({ scene: mapped.scene, text: 'Arrangement updated.' });
        } catch (failure) {
            if (!controller.signal.aborted) setFeedback({ scene, layout, error: true,
                text: failure instanceof Error ? failure.message : 'The layers could not be arranged.' });
        } finally {
            if (request.current === controller) { request.current = undefined; setBusy(false); }
        }
    }
    function actionButton(plan: typeof plans.alignment[number]) {
        const { action, label, path, reason, next } = plan;
        return <button key={action} type="button" className="arrange-button" aria-label={label}
            aria-disabled={!!reason || busy} data-tooltip={reason ?? label} data-tooltip-trigger={reason ? true : undefined}
            onClick={() => { if (next && !busy) void apply(next); }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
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
        <SettingsGroup title={wholeGroup ? 'Arrange members' : 'Arrange selection'} meta={bounds && `${bounds.width} × ${bounds.height} px`}
            contentClassName="arrange-panel" busy={busy}>
            <div className="arrange-row" role="group" aria-label="Align">
                <span className="arrange-label">Align</span>
                <div className="arrange-axes">
                    <div className="arrange-strip">{plans.alignment.slice(0, 3).map(actionButton)}</div>
                    <div className="arrange-strip">{plans.alignment.slice(3).map(actionButton)}</div>
                </div>
            </div>
            <SpacingControls axis={options.axis} gap={options.gap} maxGap={maxGap} disabled={busy}
                unavailable={Object.fromEntries(spacingModes.map((mode) => [mode, plans.spacing[mode].reason]))}
                onAxisChange={(axis) => changeOption({ axis })} onGapChange={(gap) => changeOption({ gap })}
                onSpacing={(mode) => { const next = plans.spacing[mode].next; if (next) void apply(next, bounds); }} />
            {feedback && feedback.scene === scene && (!feedback.layout || feedback.layout === layout) &&
                <p className="typography-status" role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
        </SettingsGroup>
    </>;
}
