import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { prepareDesign, serialiseDesign, type DesignDocument } from './design-file.ts';
import { draftPrefix, persistDraft, prepareDraftSwitch, readDrafts, removeDraft,
    type DraftContent, type DraftRecord, type DraftSession } from './draft-recovery.ts';

function readRecovery(sessionId: string) {
    try {
        const { drafts, damaged } = readDrafts();
        return { drafts: drafts.filter((draft) => draft.id !== sessionId), damaged, error: '' };
    } catch {
        return { drafts: [], damaged: [], error: 'Draft recovery is unavailable. Download or save your design regularly.' };
    }
}

export function useDraftRecovery({ document, savedDesignId, savedRevision, dirty, ready, revision, open, onRestore }: {
    document: DesignDocument;
    savedDesignId?: string;
    savedRevision?: string;
    dirty: boolean;
    ready: boolean;
    revision: number;
    open: boolean;
    onRestore: (document: DesignDocument & { savedDesignId?: string; savedRevision?: string }) => void;
}) {
    const [session, setSession] = useState<DraftSession>(() => ({ id: crypto.randomUUID() }));
    const [recovery, setRecovery] = useState({ drafts: [] as DraftRecord[], damaged: [] as string[], error: '' });
    const [storageError, setStorageError] = useState('');
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const latest = useRef({ session, document, savedDesignId, savedRevision, dirty, ready, revision });
    useLayoutEffect(() => { latest.current = { session, document, savedDesignId, savedRevision, dirty, ready, revision }; }, [session, document, savedDesignId, savedRevision, dirty, ready, revision]);
    const request = useRef<AbortController | undefined>(undefined);

    useEffect(() => {
        function persist() {
            const current = latest.current;
            if (!current.ready) return;
            try {
                persistDraft(current.session, current.dirty ? {
                    document: current.document, savedDesignId: current.savedDesignId, savedRevision: current.savedRevision,
                } : undefined);
                setStorageError('');
            } catch { setStorageError('Your draft could not be backed up. Choose Download editable design in Save design before leaving.'); }
        }
        persist();
        window.addEventListener('pagehide', persist);
        function warn(event: BeforeUnloadEvent) {
            if (!latest.current.dirty) return;
            persist();
            event.preventDefault();
            event.returnValue = '';
        }
        window.addEventListener('beforeunload', warn);
        return () => { window.removeEventListener('pagehide', persist); window.removeEventListener('beforeunload', warn); };
    }, [document, dirty, ready, savedDesignId, savedRevision, session]);

    useEffect(() => {
        if (!open) return;
        const refresh = () => setRecovery(readRecovery(session.id));
        refresh();
        function refreshDrafts(event: StorageEvent) {
            if (event.key === null || event.key.startsWith(draftPrefix)) refresh();
        }
        window.addEventListener('storage', refreshDrafts);
        return () => {
            window.removeEventListener('storage', refreshDrafts);
            request.current?.abort();
        };
    }, [open, session]);

    function switchDocument(incoming?: DraftContent) {
        const current = latest.current;
        const next = prepareDraftSwitch(current.session, current.dirty ? {
            document: current.document, savedDesignId: current.savedDesignId, savedRevision: current.savedRevision,
        } : undefined, incoming);
        setSession(next);
    }

    async function restore(draft: DraftRecord) {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        const snapshot = latest.current;
        setBusy(true);
        setMessage('');
        try {
            const prepared = await prepareDesign(serialiseDesign(draft.document), controller.signal);
            if (controller.signal.aborted) return;
            if (latest.current.document !== snapshot.document || latest.current.revision !== snapshot.revision)
                throw new Error('Your design changed during recovery. Restore the draft again.');
            switchDocument({ document: prepared, savedDesignId: draft.savedDesignId, savedRevision: draft.savedRevision });
            onRestore({ ...prepared, savedDesignId: draft.savedDesignId, savedRevision: draft.savedRevision });
            try { removeDraft(draft); } catch { /* Keep the original backup if storage becomes unavailable. */ }
        } catch (failure) {
            if (!controller.signal.aborted) setMessage(failure instanceof Error ? failure.message : 'The draft could not be restored. Its backup has been kept.');
        } finally {
            if (request.current === controller) { request.current = undefined; setBusy(false); }
        }
    }

    function discard(draft: DraftRecord) {
        try {
            const removed = removeDraft(draft);
            setRecovery(readRecovery(session.id));
            setMessage(removed ? '' : 'The draft changed or was discarded in another tab. Review the drafts before trying again.');
        } catch {
            setMessage('The draft could not be discarded. Its backup has been kept.');
        }
    }

    function cancel() {
        request.current?.abort();
        setMessage('');
    }

    return { recovery, storageError, message, busy, restore, discard, cancel, switchDocument };
}
