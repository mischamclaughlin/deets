import { parseDesign, serialiseDesign, type DesignDocument } from './design-file.ts';

export const draftPrefix = 'deets.draft.v1.';
interface DraftSnapshot {
    id: string;
    updatedAt: string;
    document: DesignDocument;
    savedDesignId?: string;
    savedRevision?: string;
}
export type DraftRecord = DraftSnapshot & (
    { revision: string; legacyValue?: never } | { revision?: never; legacyValue: string }
);
export type DraftContent = Pick<DraftSnapshot, 'document' | 'savedDesignId' | 'savedRevision'>;
export interface DraftSession {
    id: string;
    backup?: DraftRecord;
}
type DraftStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;
const validId = /^[a-zA-Z0-9-]{1,80}$/;
function keyFor(id: string, revision?: string) {
    if (!validId.test(id)) throw new Error('Invalid recovery draft.');
    return revision === undefined ? draftPrefix + id : `${draftPrefix}${id}.${revision}`;
}

/** Each checkpoint has an immutable key so consuming one version cannot remove a newer write. */
export function writeDraft(record: DraftSnapshot, storage: DraftStorage = localStorage): DraftRecord {
    const document = parseDesign(serialiseDesign(record.document));
    const written = { ...record, revision: crypto.randomUUID(), document };
    storage.setItem(keyFor(written.id, written.revision), JSON.stringify({ version: 1, ...written }));
    return written;
}

export function readDrafts(storage: DraftStorage = localStorage): { drafts: DraftRecord[]; damaged: string[] } {
    const drafts: DraftRecord[] = [];
    const damaged: string[] = [];
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
        .filter((key): key is string => !!key?.startsWith(draftPrefix));
    for (const key of keys) {
        try {
            const text = storage.getItem(key);
            if (text === null) continue;
            const value = JSON.parse(text) as Record<string, unknown>;
            if (!value || value.version !== 1 || typeof value.id !== 'string' ||
                (value.revision !== undefined && (typeof value.revision !== 'string' || !validId.test(value.revision))) ||
                keyFor(value.id, value.revision) !== key ||
                typeof value.updatedAt !== 'string' || new Date(value.updatedAt).toISOString() !== value.updatedAt ||
                (value.savedRevision !== undefined && typeof value.savedRevision !== 'string') ||
                (value.savedDesignId !== undefined && (typeof value.savedDesignId !== 'string' || !validId.test(value.savedDesignId))))
                throw new Error('Invalid recovery draft.');
            const document = parseDesign(serialiseDesign(value.document as DesignDocument));
            const version = value.revision === undefined ? { legacyValue: text } : { revision: value.revision };
            drafts.push({ id: value.id, ...version, updatedAt: value.updatedAt, document,
                savedDesignId: value.savedDesignId as string | undefined,
                savedRevision: value.savedRevision as string | undefined });
        } catch { damaged.push(key); }
    }
    return { drafts: drafts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), damaged };
}

export function removeDraft(draft: DraftRecord, storage: DraftStorage = localStorage): boolean {
    const key = keyFor(draft.id, draft.revision);
    const current = storage.getItem(key);
    // Legacy records have no revision and use the exact stored value as their version.
    if (current === null || (draft.revision === undefined && current !== draft.legacyValue)) return false;
    storage.removeItem(key);
    return true;
}

export function persistDraft(session: DraftSession, content?: DraftContent, storage?: DraftStorage) {
    const previous = session.backup;
    if (content) {
        const { document, savedDesignId, savedRevision } = content;
        session.backup = writeDraft({ id: session.id, updatedAt: new Date().toISOString(),
            document, savedDesignId, savedRevision }, storage);
        if (previous) {
            try { removeDraft(previous, storage); } catch { /* The new checkpoint is already stored. */ }
        }
    } else if (previous) {
        removeDraft(previous, storage);
        session.backup = undefined;
    }
}

// Only hand the caller a new session after all required backups have succeeded.
export function prepareDraftSwitch(session: DraftSession, outgoing?: DraftContent,
    incoming?: DraftContent, storage?: DraftStorage): DraftSession {
    const next = outgoing ? { id: crypto.randomUUID() } : session;
    try {
        if (outgoing) persistDraft(session, outgoing, storage);
        if (incoming) persistDraft(next, incoming, storage);
    } catch (cause) {
        throw new Error('Your draft could not be backed up. Keep editing or choose Download editable design in Save design.', { cause });
    }
    return next;
}
