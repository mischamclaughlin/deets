import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { prepareDesign, serialiseDesign, type DesignDocument } from './design-file.ts';
import { draftPrefix, prepareDraftSwitch, readDrafts, removeDraft, writeDraft, type DraftRecord } from './draft-recovery.ts';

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
    const [sessionId, setSessionId] = useState<string>(() => crypto.randomUUID());
    const [recovery, setRecovery] = useState({ drafts: [] as DraftRecord[], damaged: [] as string[], error: '' });
    const [storageError, setStorageError] = useState('');
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const latest = useRef({ sessionId, document, savedDesignId, savedRevision, dirty, ready, revision });
    useLayoutEffect(() => { latest.current = { sessionId, document, savedDesignId, savedRevision, dirty, ready, revision }; }, [sessionId, document, savedDesignId, savedRevision, dirty, ready, revision]);
    const request = useRef<AbortController | undefined>(undefined);

    useEffect(() => {
        function persist() {
            const current = latest.current;
            if (!current.ready) return;
            try {
                if (current.dirty) writeDraft({ id: current.sessionId, updatedAt: new Date().toISOString(),
                    document: current.document, savedDesignId: current.savedDesignId, savedRevision: current.savedRevision });
                else removeDraft(current.sessionId);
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
    }, [document, dirty, ready, savedDesignId, savedRevision, sessionId]);

    useEffect(() => {
        if (!open) return;
        function refresh() {
            try {
                const { drafts, damaged } = readDrafts();
                setRecovery({ drafts: drafts.filter((draft) => draft.id !== sessionId), damaged, error: '' });
            } catch {
                setRecovery({ drafts: [], damaged: [], error: 'Draft recovery is unavailable. Download or save your design regularly.' });
            }
        }
        refresh();
        function refreshDrafts(event: StorageEvent) {
            if (event.key === null || event.key.startsWith(draftPrefix)) refresh();
        }
        window.addEventListener('storage', refreshDrafts);
        return () => {
            window.removeEventListener('storage', refreshDrafts);
            request.current?.abort();
        };
    }, [open, sessionId]);

    function switchDocument(incoming?: Omit<DraftRecord, 'id' | 'updatedAt'>) {
        const current = latest.current;
        const nextId = prepareDraftSwitch(sessionId, current.dirty ? {
            document: current.document, savedDesignId: current.savedDesignId, savedRevision: current.savedRevision,
        } : undefined, incoming);
        setSessionId(nextId);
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
            try { removeDraft(draft.id); } catch { /* Keep the original backup if storage becomes unavailable. */ }
            setRecovery((current) => ({ ...current, drafts: current.drafts.filter((item) => item.id !== draft.id) }));
        } catch (failure) {
            if (!controller.signal.aborted) setMessage(failure instanceof Error ? failure.message : 'The draft could not be restored. Its backup has been kept.');
        } finally {
            if (request.current === controller) { request.current = undefined; setBusy(false); }
        }
    }

    function discard(id: string) {
        try {
            removeDraft(id);
            setRecovery((current) => ({ ...current, drafts: current.drafts.filter((item) => item.id !== id) }));
            setMessage('');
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
