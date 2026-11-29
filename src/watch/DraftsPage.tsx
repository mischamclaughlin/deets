import { DesignCollectionPage } from './DesignCollectionPage.tsx';
import type { useDraftRecovery } from './useDraftRecovery.ts';

export function DraftsPage({ drafts, ready }: {
    drafts: ReturnType<typeof useDraftRecovery>;
    ready: boolean;
}) {
    const { recovery, storageError, message, busy, restore, discard } = drafts;

    return <DesignCollectionPage title="Drafts" description="Recover unsaved designs backed up in this browser.">
        <div aria-busy={busy}>
            {recovery.error && <p className="saved-designs-feedback" role="alert">{recovery.error}</p>}
            {storageError && <p className="saved-designs-feedback" role="alert">{storageError}</p>}
            {recovery.damaged.length > 0 && <p className="saved-designs-feedback" role="alert">A damaged recovery draft has been kept in browser storage.</p>}
            {message && <p className="saved-designs-feedback" role="alert">{message}</p>}
            {recovery.drafts.length > 0 ? <ul className="saved-designs-grid" aria-label="Recovery drafts">
                {recovery.drafts.map((draft) => {
                    const name = draft.document.scene.name;
                    return <li key={draft.revision === undefined ? draft.id : `${draft.id}.${draft.revision}`} className="saved-design-card">
                        <div>
                            <h3>{name}</h3>
                            <time className="saved-design-card-meta" dateTime={draft.updatedAt}>{new Date(draft.updatedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</time>
                        </div>
                        <div className="saved-design-card-actions">
                            <button type="button" className="design-primary" disabled={!ready || busy}
                                aria-label={`Restore draft ${name}`} onClick={() => void restore(draft)}>Restore draft</button>
                            <button type="button" disabled={busy} aria-label={`Discard draft ${name}`}
                                onClick={() => discard(draft)}>Discard draft</button>
                        </div>
                    </li>;
                })}
            </ul> : !recovery.error && <div className="saved-designs-empty"><h3>No recoverable drafts</h3></div>}
        </div>
    </DesignCollectionPage>;
}
