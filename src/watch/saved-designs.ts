import { parseDesign, serialiseDesign, type DesignDocument } from './design-file.ts';

export interface SavedDesign {
    id: string;
    name: string;
    updatedAt: string;
    revision: string;
    document: DesignDocument;
}
export type DesignStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;
export const savedDesignPrefix = 'deets.saved-design.v1.';

function storageOperation<T>(operation: () => T): T {
    try { return operation(); } catch (failure) {
        if (failure instanceof Error && failure.name === 'QuotaExceededError')
            throw new Error('Browser storage is full. Choose Download editable design or delete an older saved design.', { cause: failure });
        throw new Error('Saved designs are unavailable in this browser. Allow website storage or choose Download editable design.', { cause: failure });
    }
}

function resolveStorage(storage?: DesignStorage): DesignStorage {
    return storage ?? storageOperation(() => {
        if (!globalThis.localStorage) throw new Error('Storage unavailable');
        return globalThis.localStorage;
    });
}

function recordKey(id: string): string {
    if (!/^[a-zA-Z0-9-]{1,80}$/.test(id)) throw new Error('Choose a valid saved design.');
    return savedDesignPrefix + id;
}

function readRecord(text: string, key: string): SavedDesign {
    try {
        const value = JSON.parse(text) as Record<string, unknown>;
        if (!value || Array.isArray(value) || value.version !== 1 || typeof value.id !== 'string' ||
            recordKey(value.id) !== key || typeof value.name !== 'string' ||
            !value.name.trim() || value.name.length > 60 || value.name !== value.name.trim() ||
            (value.revision !== undefined && (typeof value.revision !== 'string' || !value.revision)) ||
            typeof value.updatedAt !== 'string' || new Date(value.updatedAt).toISOString() !== value.updatedAt)
            throw new Error('Invalid saved design');
        const document = parseDesign(JSON.stringify({ format: 'deets', version: 1,
            ...(value.document as object) }));
        if (document.scene.name !== value.name) throw new Error('Invalid saved design name');
        return { id: value.id, name: value.name, updatedAt: value.updatedAt, revision: value.revision ?? value.updatedAt, document };
    } catch {
        throw new Error('A saved design could not be read. Its stored data has been kept.');
    }
}

/** Separate records keep saves in other tabs from replacing the whole collection. */
export function listSavedDesigns(storage?: DesignStorage) {
    const target = resolveStorage(storage);
    const keys = storageOperation(() => Array.from({ length: target.length }, (_, index) => target.key(index))
        .filter((key): key is string => key !== null && key.startsWith(savedDesignPrefix)));
    const designs: SavedDesign[] = [];
    const damaged: string[] = [];
    for (const key of keys) {
        const text = storageOperation(() => target.getItem(key));
        if (text === null) continue;
        try { designs.push(readRecord(text, key)); }
        catch { damaged.push(key.slice(savedDesignPrefix.length)); }
    }
    designs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    return { designs, damaged };
}

export function readSavedDesign(id: string, storage?: DesignStorage): SavedDesign | undefined {
    const key = recordKey(id);
    const target = resolveStorage(storage);
    const text = storageOperation(() => target.getItem(key));
    return text === null ? undefined : readRecord(text, key);
}

export interface SavedIdentity {
    savedDesignId?: string;
    savedRevision?: string;
}

export async function saveDesign(document: DesignDocument, identity: SavedIdentity = {}, storage?: DesignStorage,
    signal?: AbortSignal): Promise<SavedDesign> {
    const name = document.scene.name.trim();
    if (!name || name.length > 60) throw new Error('Give the design a name from 1 to 60 characters.');
    const snapshot = parseDesign(serialiseDesign({ ...document, scene: { ...document.scene, name } }));
    const target = resolveStorage(storage);
    const id = identity.savedDesignId ?? globalThis.crypto.randomUUID();
    const key = recordKey(id);
    function write(): SavedDesign {
        signal?.throwIfAborted();
        const saved = { id, name, updatedAt: new Date().toISOString(), revision: crypto.randomUUID(), document: snapshot };
        storageOperation(() => target.setItem(key, JSON.stringify({ version: 1, ...saved })));
        return saved;
    }
    if (!identity.savedDesignId) return write();
    // localStorage cannot compare and replace atomically across tabs on its own.
    if (!globalThis.navigator?.locks)
        throw new Error('This browser cannot safely update a shared design. Choose Save a copy or Download editable design.');
    return navigator.locks.request(key, { signal }, async () => {
        const latest = readSavedDesign(id, target);
        if (!latest || latest.revision !== identity.savedRevision)
            throw new Error('The saved design changed or was deleted in another tab. Your edits are still here. Choose Save a copy to keep them.');
        return write();
    });
}

const activeKey = 'deets.active-saved-design.v1';

export function activeSavedDesign(): SavedDesign | undefined {
    // Session storage is per tab. A dirty document still has a separate recovery draft.
    try {
        const id = sessionStorage.getItem(activeKey);
        return id ? readSavedDesign(id) : undefined;
    } catch { return undefined; }
}

export function rememberActiveDesign(id?: string) {
    try {
        if (id) sessionStorage.setItem(activeKey, id);
        else sessionStorage.removeItem(activeKey);
    } catch { /* Browser storage may be disabled. File backups remain available. */ }
}

export async function deleteSavedDesign({ id, revision }: Pick<SavedDesign, 'id' | 'revision'>,
    storage?: DesignStorage): Promise<void> {
    const target = resolveStorage(storage);
    const key = recordKey(id);
    if (!globalThis.navigator?.locks)
        throw new Error('This browser cannot safely delete a shared design.');
    await navigator.locks.request(key, async () => {
        const latest = readSavedDesign(id, target);
        if (!latest || latest.revision !== revision)
            throw new Error('The saved design changed or was deleted in another tab. Review the saved designs before trying again.');
        storageOperation(() => target.removeItem(key));
    });
}
