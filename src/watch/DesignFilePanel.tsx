import { useLayoutEffect, useRef, useState } from 'react';
import { EditorTooltips } from "./EditorTooltips.tsx";
import { HelpTooltip } from "./HelpTooltip.tsx";
import { designFilename, serialiseDesign, type DesignDocument } from './design-file.ts';
import { downloadFile } from "./download-file.ts";
import { saveDesign, type SavedIdentity } from './saved-designs.ts';
import './DesignFilePanel.css';

export function DesignFilePanel({ scene, grid, layout, disabled, savedDesignId, savedRevision, hasUnsavedChanges, page, onNew, onSaved, onBrowse, onBrowseDrafts }: DesignDocument & SavedIdentity & {
    disabled: boolean;
    hasUnsavedChanges: boolean;
    page: "editor" | "designs" | "drafts";
    onNew: () => void;
    onSaved: (id: string, name: string, revision: string) => void;
    onBrowse: () => void;
    onBrowseDrafts: () => void;
}) {
    const [naming, setNaming] = useState(false);
    const [confirmingNew, setConfirmingNew] = useState(false);
    return <section className="design-files" aria-label="Design library">
        <div className="design-file-actions" role="group" aria-label="Design actions">
            <button type="button" aria-label="New design" data-tooltip="New design" disabled={disabled} onClick={() => {
                if (hasUnsavedChanges) setConfirmingNew(true);
                else onNew();
            }}><DesignActionIcon kind="new" /></button>
            <button type="button" aria-label="Save design" data-tooltip="Save design" disabled={disabled} onClick={() => setNaming(true)}><DesignActionIcon kind="save" /></button>
            <button data-browse-designs aria-current={page === "designs" ? "page" : undefined} type="button" aria-label="Saved designs" data-tooltip="Browse designs saved in this browser." disabled={disabled} onClick={onBrowse}><DesignActionIcon kind="browse" /></button>
            <button data-browse-drafts aria-current={page === "drafts" ? "page" : undefined} type="button" aria-label="Drafts" data-tooltip="Drafts" onClick={onBrowseDrafts}><DesignActionIcon kind="drafts" /></button>
        </div>
        {confirmingNew && <NewDesignDialog onDismiss={() => setConfirmingNew(false)} onConfirm={() => {
            setConfirmingNew(false);
            onNew();
        }} />}
        {naming && <SaveDesignDialog document={{ scene, grid, ...(layout === undefined ? {} : { layout }) }} savedDesignId={savedDesignId} savedRevision={savedRevision} onDismiss={() => setNaming(false)}
            onSaved={(id, name, revision) => {
                onSaved(id, name, revision);
                setNaming(false);
            }} />}
    </section>;
}

function DesignActionIcon({ kind }: { kind: 'new' | 'save' | 'browse' | 'drafts' }) {
    return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        {kind === 'new' ? <><path d="M14 3H5v18h14V8zM14 3v5h5M8 14h8m-4-4v8" /></>
            : kind === 'save' ? <><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2ZM7 3v6h10V3M7 21v-8h10v8" /></>
            : kind === 'drafts' ? <path d="M7 3h8l4 4v14H7zM15 3v4h4M10 11h6m-6 4h6M4 6v12" />
                : <path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7h18" />}
    </svg>;
}

function SaveDesignDialog({ document, savedDesignId, savedRevision, onSaved, onDismiss }: SavedIdentity & {
    document: DesignDocument;
    onSaved: (id: string, name: string, revision: string) => void;
    onDismiss: () => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const input = useRef<HTMLInputElement>(null);
    const [name, setName] = useState(document.scene.name);
    const [error, setError] = useState<string>();
    useLayoutEffect(() => {
        const target = dialog.current!;
        target.showModal();
        input.current?.focus();
        input.current?.select();
        return () => target.close();
    }, []);
    const request = useRef<AbortController | undefined>(undefined);
    const [saving, setSaving] = useState(false);
    useLayoutEffect(() => () => request.current?.abort(), [document.scene, document.grid, document.layout, savedDesignId, savedRevision]);
    async function save(copy = false) {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setSaving(true);
        try {
            const saved = await saveDesign({ ...document, scene: { ...document.scene, name } },
                copy ? {} : { savedDesignId, savedRevision }, undefined, controller.signal);
            if (!controller.signal.aborted) onSaved(saved.id, saved.name, saved.revision);
        } catch (failure) {
            if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'The design could not be saved.');
        } finally {
            request.current = undefined;
            setSaving(false);
        }
    }
    return <dialog className="design-name-dialog" ref={dialog} aria-labelledby="save-design-heading"
        onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}
        onCancel={(event) => { event.preventDefault(); onDismiss(); }}>
        <form onSubmit={(event) => { event.preventDefault(); save(); }}>
            <div className="help-tooltip-label">
                <h2 id="save-design-heading">Save design</h2>
                <HelpTooltip label="About saving designs"
                    text="Save your watch face and grid in this browser. Custom fonts need their original local files." />
            </div>
            <label htmlFor="saved-design-name">Design name</label>
            <input id="saved-design-name" ref={input} type="text" maxLength={60} required value={name}
                aria-invalid={error ? true : undefined} aria-describedby={error ? 'save-design-error' : undefined}
                onChange={(event) => { setName(event.target.value); setError(undefined); }} />
            {error && <p id="save-design-error" className="typography-status" role="alert">{error}</p>}
            <div className="design-name-actions">
                <button type="button" onClick={() => downloadFile(
                    new Blob([serialiseDesign(document)], { type: 'application/json' }), designFilename(document.scene.name),
                )}>Download editable design</button>
                <button type="button" onClick={onDismiss}>Cancel</button>
                {savedDesignId && <button type="button" disabled={saving || !name.trim()} onClick={() => save(true)}>Save a copy</button>}
                <button className="design-primary" type="submit" disabled={saving || !name.trim()}>{savedDesignId ? 'Save changes' : 'Save design'}</button>
            </div>
        </form>
        <EditorTooltips editor={dialog} />
    </dialog>;
}

function NewDesignDialog({ onDismiss, onConfirm }: { onDismiss: () => void; onConfirm: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const cancel = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        const target = dialog.current!;
        target.showModal();
        cancel.current?.focus();
        return () => target.close();
    }, []);
    return <dialog className="design-name-dialog" ref={dialog} aria-labelledby="new-design-heading" aria-describedby="new-design-description"
        onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}
        onCancel={(event) => { event.preventDefault(); onDismiss(); }}>
        <h2 id="new-design-heading">Start a new design?</h2>
        <p id="new-design-description">You have unsaved changes. Starting a new design will discard them.</p>
        <div className="design-name-actions">
            <button ref={cancel} type="button" onClick={onDismiss}>Keep editing</button>
            <button className="element-action-danger" type="button" onClick={onConfirm}>Discard and create</button>
        </div>
    </dialog>;
}
