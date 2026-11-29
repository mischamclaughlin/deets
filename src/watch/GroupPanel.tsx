import { SettingsGroup } from "./SettingsGroup.tsx";
import { HelpTooltip } from "./HelpTooltip.tsx";
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Scene } from '../../shared/scene.ts';
import { mapWatch } from './api.ts';
import type { DesignDocument } from './design-file.ts';
import { assignLayersToGroup, groupLayers, linkedElementIds, removeLayersFromGroups, renameElementGroup,
    ungroupLayers, type EditorLayout, type ElementGroup } from './editor-layout.ts';
import { elementName } from './element-name.ts';
import './GroupPanel.css';

function GroupName({ name, disabled, onCommit }: { name: string; disabled: boolean; onCommit: (name: string) => void }) {
    const [draft, setDraft] = useState({ original: name, value: name });
    const value = draft.original === name ? draft.value : name;
    const commit = () => { if (value !== name) onCommit(value); };
    return <form onSubmit={(event) => { event.preventDefault(); commit(); }}>
        <label className="group-field">Name
            <input type="text" maxLength={60} value={value} disabled={disabled} aria-label="Group name"
                onChange={(event) => setDraft({ original: name, value: event.target.value })} onBlur={commit}
                onKeyDown={(event) => {
                    if (event.key !== 'Escape') return;
                    event.stopPropagation();
                    setDraft({ original: name, value: name });
                }} />
        </label>
    </form>;
}

/** Group organisation is independent of the current arrangement. */
export function GroupPanel({ scene, layout, ids, group, onDocumentChange, onSelect }: {
    scene: Scene; layout?: EditorLayout; ids: string[];
    group?: ElementGroup;
    onDocumentChange: Dispatch<SetStateAction<DesignDocument>>;
    onSelect: (ids: string[]) => void;
}) {
    const groups = layout?.groups ?? [];
    const grouped = groups.some((item) => item.elementIds.some((id) => ids.includes(id)));
    const value = group?.id ?? (grouped ? '__mixed__' : '');
    const members = [...new Set(ids.flatMap((id) => linkedElementIds(scene, id, layout)))];
    const includesRing = scene.elements.some((element) => members.includes(element.id) && element.source === 'secondsRing');
    const canCreate = members.length >= 2 && !includesRing;
    const wholeGroupSelected = !!group && group.elementIds.every((id) => ids.includes(id));
    const [newName, setNewName] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<{ scene: Scene; message: string }>();
    const latest = useRef({ scene, layout });
    const request = useRef<AbortController | undefined>(undefined);
    useLayoutEffect(() => { latest.current = { scene, layout }; }, [scene, layout]);
    useEffect(() => () => request.current?.abort(), []);

    function reportError(failure: unknown, fallback: string) {
        setError({ scene, message: failure instanceof Error ? failure.message : fallback });
    }

    function change(make: () => EditorLayout) {
        try {
            const next = make();
            onDocumentChange((document) => document.scene === scene && document.layout === layout ? { ...document, layout: next } : document);
            setError(undefined);
        } catch (failure) { reportError(failure, 'The group could not be updated.'); }
    }
    async function duplicate() {
        if (!group || request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setBusy(true); setError(undefined);
        try {
            const originals = scene.elements.filter((element) => group.elementIds.includes(element.id));
            const copies = originals.map((element) => ({ ...element, id: `copy_${crypto.randomUUID().replaceAll('-', '')}` }));
            const idMap = new Map(originals.map((element, index) => [element.id, copies[index].id]));
            for (const copy of copies) if (copy.activityId) {
                if (idMap.has(copy.activityId)) copy.activityId = idMap.get(copy.activityId);
                else delete copy.activityId;
            }
            const next = { ...scene, elements: [...scene.elements, ...copies] };
            const copied = copies.map((element) => element.id);
            const nextLayout = groupLayers(next, layout, copied, `${group.name.slice(0, 55)} copy`);
            const mapped = await mapWatch(next, false, controller.signal);
            if (controller.signal.aborted) return;
            if (latest.current.scene !== scene || latest.current.layout !== layout) throw new Error('The design changed. Duplicate the group again.');
            onDocumentChange((document) => document.scene === scene && document.layout === layout
                ? { ...document, scene: mapped.scene, layout: nextLayout } : document);
            onSelect(copied);
        } catch (failure) {
            if (!controller.signal.aborted) reportError(failure, 'The group could not be duplicated.');
        } finally { if (request.current === controller) { request.current = undefined; setBusy(false); } }
    }
    const membershipControl = <label className="group-field">Assign selection to
            <select aria-label="Element group" data-tooltip="Move the selected layers and their linked activity parts into a group." value={value} disabled={busy || includesRing} onChange={(event) => change(() => event.target.value
                ? assignLayersToGroup(scene, layout, ids, event.target.value) : removeLayersFromGroups(scene, layout, ids))}>
                <option value="">No group</option>
                {value === '__mixed__' && <option value="__mixed__" disabled>Mixed groups</option>}
                {groups.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.elementIds.length}</option>)}
            </select>
        </label>;
    return <section className="group-panel" aria-label="Element group" aria-busy={busy}>
        {group ? <>
            <SettingsGroup title="Group settings" contentClassName="group-settings">
                <GroupName key={group.id} name={group.name} disabled={busy} onCommit={(name) => change(() => renameElementGroup(scene, layout, group.id, name))} />
                <div className="group-selection">
                    <span>{wholeGroupSelected ? `${ids.length} members selected` : `${ids.length} of ${group.elementIds.length} selected`}</span>
                    <button type="button" disabled={busy} onClick={() => onSelect(group.elementIds)}>
                        {wholeGroupSelected ? 'Arrange members' : 'Select group'}
                    </button>
                </div>
            </SettingsGroup>
            <SettingsGroup title="Members" meta={String(group.elementIds.length)}>
                <ul className="group-members" aria-label={`${group.name} members`}>
                    {group.elementIds.map((id) => <li key={id}>
                        <button className="group-member" type="button" disabled={busy} aria-pressed={ids.includes(id)}
                            onClick={() => onSelect([id])}><span className="group-member-dot" aria-hidden="true" />{elementName(scene, id)}</button>
                        <button className="group-remove" type="button" disabled={busy}
                            aria-label={`Remove ${elementName(scene, id)} from ${group.name}`} data-tooltip="Remove from group"
                            onClick={() => change(() => removeLayersFromGroups(scene, layout, [id]))}>
                            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" /></svg>
                        </button>
                    </li>)}
                </ul>
            </SettingsGroup>
            <SettingsGroup title="Manage group" contentClassName="group-settings">
                {membershipControl}
                <div className="group-actions">
                    <button type="button" disabled={busy || scene.elements.length + group.elementIds.length > 40 || groups.length >= 20}
                        onClick={() => void duplicate()}>Duplicate group</button>
                    <button type="button" className="group-ungroup" disabled={busy} onClick={() => change(() => ungroupLayers(layout, group.elementIds))}>Ungroup</button>
                </div>
            </SettingsGroup>
        </> : <SettingsGroup title={canCreate ? 'New group' : 'Group membership'} contentClassName="group-settings">
            {canCreate ? <form className="group-create" onSubmit={(event) => {
                event.preventDefault();
                change(() => groupLayers(scene, layout, ids, newName.trim() || `Group ${groups.length + 1}`));
            }}>
                <label className="group-field">Name<input type="text" maxLength={60} placeholder={`Group ${groups.length + 1}`}
                    value={newName} disabled={busy} onChange={(event) => setNewName(event.target.value)} /></label>
                <button className="group-create-button" type="submit" disabled={busy}>{grouped ? 'Merge into new group' : 'Create group'}</button>
                {grouped && <span className="group-hint">Includes all {members.length} members of the combined selection.</span>}
            </form> : includesRing && <HelpTooltip label="About grouping the seconds ring"
                text="The outer seconds ring stays outside movable groups." />}
            {groups.length > 0 && membershipControl}
            {!canCreate && !includesRing && groups.length === 0 &&
                <p className="group-hint">Shift-click another element to create a group.</p>}
        </SettingsGroup>}
        {error?.scene === scene && <p className="typography-status" role="alert">{error.message}</p>}
    </section>;
}
