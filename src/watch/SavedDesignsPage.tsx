import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { devices } from '../../shared/scene.ts';
import { UploadedFontUnavailable } from './api.ts';
import { prepareDesign, restoreDesignFont, serialiseDesign, type DesignDocument } from './design-file.ts';
import { deleteSavedDesign, listSavedDesigns, readSavedDesign, type SavedDesign } from './saved-designs.ts';
import { gridLines } from './grid.ts';
import { DesignCollectionPage } from './DesignCollectionPage.tsx';

function readLibrary(): { designs: SavedDesign[]; error?: string } {
    try {
        const { designs, damaged } = listSavedDesigns();
        return { designs, error: damaged.length ? `Unreadable saved entries: ${damaged.join(', ')}. Their stored data has been kept.` : undefined };
    }
    catch (failure) { return { designs: [], error: failure instanceof Error ? failure.message : 'Saved designs could not be read.' }; }
}

export function SavedDesignsPage({ onBack, onOpen }: {
    onBack: () => void;
    onOpen: (document: DesignDocument, id: string, revision: string) => void;
}) {
    const [library, setLibrary] = useState(readLibrary);
    const [query, setQuery] = useState('');
    const [opening, setOpening] = useState<string>();
    const [confirmDelete, setConfirmDelete] = useState<SavedDesign>();
    const [deleting, setDeleting] = useState(false);
    const [deleteError, setDeleteError] = useState('');
    const [message, setMessage] = useState('');
    const [fontRecovery, setFontRecovery] = useState<{ id: string; revision: string; family: string }>();
    const fontInput = useRef<HTMLInputElement>(null);
    const request = useRef<AbortController | undefined>(undefined);
    useLayoutEffect(() => () => request.current?.abort(), []);
    useEffect(() => {
        const refresh = () => setLibrary(readLibrary());
        window.addEventListener('storage', refresh);
        return () => window.removeEventListener('storage', refresh);
    }, []);
    const matches = library.designs.filter((design) => design.name.toLocaleLowerCase('en-GB').includes(query.trim().toLocaleLowerCase('en-GB')));
    const recoveryDesign = library.designs.find((design) => design.id === fontRecovery?.id && design.revision === fontRecovery.revision);

    async function open(design: SavedDesign, recovery?: { file: File; family: string }) {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setOpening(design.id);
        setMessage('');
        setFontRecovery(undefined);
        let missingFamily = recovery?.family;
        try {
            if (recovery) await restoreDesignFont(recovery.file, recovery.family, controller.signal);
            missingFamily = undefined;
            const document = await prepareDesign(serialiseDesign(design.document), controller.signal);
            if (controller.signal.aborted) return;
            if (recovery && readSavedDesign(design.id)?.revision !== design.revision)
                throw new Error('This saved design changed during font recovery. Refresh Saved designs and open it again.');
            onOpen(document, design.id, design.revision);
        } catch (failure) {
            if (controller.signal.aborted) return;
            if (failure instanceof UploadedFontUnavailable) missingFamily = failure.family;
            if (missingFamily) setFontRecovery({ id: design.id, revision: design.revision, family: missingFamily });
            setLibrary((current) => ({ ...current,
                error: failure instanceof Error ? failure.message : 'The design could not be opened.' }));
        } finally {
            if (request.current === controller) { request.current = undefined; setOpening(undefined); }
        }
    }

    async function remove(design: SavedDesign) {
        setDeleting(true);
        setDeleteError('');
        setMessage('');
        try {
            await deleteSavedDesign(design);
            setLibrary(readLibrary());
            setMessage(`Deleted ${design.name}.`);
        } catch (failure) {
            setLibrary(readLibrary());
            setDeleteError(failure instanceof Error ? failure.message : 'The design could not be deleted.');
        } finally {
            setConfirmDelete(undefined);
            setDeleting(false);
        }
    }

    return <DesignCollectionPage title="Saved designs" description="Designs stay on this browser and device. Clearing browser data removes them."
        count={`${library.designs.length} ${library.designs.length === 1 ? 'design' : 'designs'}`}>
        <label className="saved-designs-search"><span>Search designs</span><input type="search" placeholder="Find a design…" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        {library.error && <div className="saved-designs-feedback" role="alert"><p>{library.error}</p>
            {fontRecovery && recoveryDesign ? <>
                <button type="button" disabled={!!opening || deleting} onClick={() => fontInput.current?.click()}>Re-upload original font…</button>
                <input ref={fontInput} type="file" accept=".ttf,.otf" aria-label="Re-upload original font" hidden onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) void open(recoveryDesign, { file, family: fontRecovery.family });
                }} />
            </> : <button type="button" onClick={() => setLibrary(readLibrary())}>Retry</button>}
        </div>}
        {deleteError && <p className="saved-designs-feedback" role="alert">{deleteError}</p>}
        {message && <p className="saved-designs-feedback" role="status">{message}</p>}
        {matches.length > 0 ? <ul className="saved-designs-grid" aria-label="Saved designs">
            {matches.map((design) => {
                const scene = design.document.scene;
                const guideCount = gridLines(devices[scene.device], scene.edgeInset ?? 0, { ...design.document.grid, visible: true }).length;
                return <li key={design.id} className="saved-design-card" aria-busy={opening === design.id}>
                    <div>
                        <h3>{design.name}</h3>
                        <div className="saved-design-card-meta">
                            <span>{devices[scene.device]} × {devices[scene.device]} px</span>
                            <span>{scene.elements.length} {scene.elements.length === 1 ? 'element' : 'elements'} · {guideCount} {guideCount === 1 ? 'guide' : 'guides'}</span>
                            <time dateTime={design.updatedAt}>Saved {new Date(design.updatedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</time>
                        </div>
                    </div>
                    {confirmDelete?.id === design.id ? <div className="saved-design-delete-confirm"><p>Delete {confirmDelete.name}?</p><div className="saved-design-card-actions">
                        <button type="button" className="design-danger" disabled={!!opening || deleting} onClick={() => void remove(confirmDelete)}>Delete</button>
                        <button type="button" disabled={deleting} onClick={() => setConfirmDelete(undefined)}>Keep design</button></div></div>
                        : <div className="saved-design-card-actions"><button type="button" className="design-primary" disabled={!!opening || deleting} onClick={() => void open(design)} aria-label={`Open ${design.name}`}>{opening === design.id ? 'Opening…' : 'Open design'}</button>
                            <button type="button" disabled={!!opening || deleting} onClick={() => { setDeleteError(''); setConfirmDelete(design); }} aria-label={`Delete ${design.name}`}>Delete</button></div>}
                </li>;
            })}
        </ul> : !library.error && <div className="saved-designs-empty">
            <h3>{query.trim() ? 'No matching designs' : 'No saved designs'}</h3>
            <button type="button" data-tooltip={query.trim() ? 'Clear the search to try another name.' : 'Choose Save design in the editor to start your collection.'}
                onClick={query.trim() ? () => setQuery('') : onBack}>{query.trim() ? 'Clear search' : 'Back to editor'}</button></div>}
    </DesignCollectionPage>;
}
