import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { bluetoothProducts } from '../../shared/wireless-sync.ts';
import type { InstalledWatchFace, NearbyWatch, RememberedWatch, WirelessEvent } from '../../shared/wireless-sync.ts';
import { discoverWatches, identifyWatchDesign, listWirelessFaces, removeWirelessFace, sendWirelessDesign } from './api.ts';
import type { DesignDocument } from './design-file.ts';
import { watchNames } from './watch-names.ts';
import { FileActionFeedback } from './FileActionFeedback.tsx';
import { rememberWirelessFacePreview, withWirelessFacePreviews } from './wireless-face-previews.ts';
import { listSavedDesigns } from './saved-designs.ts';
import './SendToWatch.css';

const watchPreference = 'deets-bluetooth-watch-v1';

interface WatchActivity {
    label: string;
    kind: 'scan' | 'send' | 'faces' | 'remove';
    percent?: number;
    cancelling?: boolean;
}

function storedWatch(): RememberedWatch | undefined {
    try {
        const watch = JSON.parse(localStorage.getItem(watchPreference) ?? 'null') as RememberedWatch | null;
        if (watch && typeof watch.id === 'string' && typeof watch.name === 'string' &&
            Number.isInteger(watch.product) && Number.isInteger(watch.unit) && typeof watch.firmware === 'string') return watch;
    } catch { /* Browser storage may be disabled. */ }
}

export function SendToWatch({ scene, grid, layout, disabled, onChooseTarget }: DesignDocument & {
    disabled: boolean;
    onChooseTarget: () => void;
}) {
    const dialogue = useRef<HTMLDialogElement>(null);
    const scanButton = useRef<HTMLButtonElement>(null);
    const operation = useRef<AbortController>(null);
    const snapshot = useRef<DesignDocument>(null);
    const title = useId();
    const [dialogueOpen, setDialogueOpen] = useState(false);
    const [remembered, setRemembered] = useState(storedWatch);
    const [watches, setWatches] = useState<NearbyWatch[]>();
    const [faces, setFaces] = useState<ReturnType<typeof withWirelessFacePreviews>>();
    const [selected, setSelected] = useState('');
    const [activity, setActivity] = useState<WatchActivity>();
    const [result, setResult] = useState<Extract<WirelessEvent, { phase: 'complete' }>>();
    const [changingWatch, setChangingWatch] = useState(false);
    const [error, setError] = useState('');
    const [cancelled, setCancelled] = useState('');
    const [removed, setRemoved] = useState('');
    const supported = bluetoothProducts[scene.device];
    const canSend = !!remembered && !!supported?.includes(remembered.product);
    const busy = activity !== undefined;
    const canCancel = activity?.kind === 'send' && !activity.cancelling && activity.percent !== 100;
    const setup = !!supported && (!remembered || changingWatch || !!watches?.length);

    useEffect(() => () => operation.current?.abort(), []);
    useEffect(() => {
        if (changingWatch && dialogueOpen) scanButton.current?.focus();
    }, [changingWatch, dialogueOpen]);

    async function run(initial: WatchActivity, execute: (signal: AbortSignal) => Promise<void>) {
        if (operation.current) return;
        const controller = new AbortController();
        operation.current = controller;
        setActivity(initial);
        const refreshingFaces = initial.kind === 'faces' || initial.kind === 'remove';
        if (!refreshingFaces) setFaces(undefined);
        setCancelled('');
        setRemoved('');
        setError('');
        setResult(undefined);
        try {
            await execute(controller.signal);
        } catch (failure) {
            if (refreshingFaces) setFaces(undefined);
            if (!controller.signal.aborted) {
                setError(failure instanceof Error ? failure.message : 'The Bluetooth operation could not complete. Try again.');
            }
        } finally {
            operation.current = null;
            setActivity(undefined);
        }
    }

    function remember(watch?: RememberedWatch) {
        setRemembered(watch);
        setFaces(undefined);
        try {
            if (watch) localStorage.setItem(watchPreference, JSON.stringify(watch));
            else localStorage.removeItem(watchPreference);
        } catch { /* The watch can still be used for this session. */ }
    }

    function open() {
        setWatches(undefined);
        setFaces(undefined);
        setSelected('');
        setChangingWatch(false);
        dialogue.current?.showModal();
        setDialogueOpen(true);
    }

    function send(design: DesignDocument, watch: NearbyWatch, pair: boolean) {
        void run({ label: 'Preparing design…', kind: 'send' }, (signal) => sendWirelessDesign(design, watch, pair, (event) => {
            switch (event.phase) {
            case 'connecting':
                setActivity({ label: pair ? 'Connecting. Confirm the pairing code if prompted.' : 'Reconnecting to watch…', kind: 'send' });
                break;
            case 'connected':
                remember(event.watch);
                setChangingWatch(false);
                setWatches(undefined);
                setSelected('');
                break;
            case 'compiling':
                setActivity({ label: 'Compiling design…', kind: 'send' });
                break;
            case 'transferring':
                setActivity({ label: 'Sending to watch…', kind: 'send', percent: Math.floor(100 * event.bytes / event.total) });
                break;
            case 'checking':
                setActivity({ label: 'Checking the watch’s app list…', kind: 'send', percent: 100 });
                break;
            case 'complete':
                setResult(event);
                break;
            }
        }, signal));
    }

    function cancelSend() {
        const controller = operation.current;
        if (!canCancel || !controller || controller.signal.aborted) return;
        setActivity({ ...activity, label: 'Cancelling send…', cancelling: true });
        setCancelled(activity.percent === undefined
            ? 'Send cancelled.'
            : 'Send cancelled. Check the watch-face picker before retrying.');
        controller.abort();
    }

    function clickSend() {
        const design = structuredClone({ scene, grid, layout });
        snapshot.current = design;
        if (canSend && remembered) send(design, remembered, false);
        else open();
    }

    function chooseTarget() {
        dialogue.current?.close();
        onChooseTarget();
    }

    function scan() {
        void run({ label: 'Scanning for nearby Garmin watches…', kind: 'scan' }, async (signal) => {
            setSelected('');
            setWatches(await discoverWatches(signal));
        });
    }

    function scanFaces(watch: RememberedWatch) {
        void run({ label: 'Scanning the watch for installed designs…', kind: 'faces' }, async (signal) => {
            const rows = withWirelessFacePreviews(await listWirelessFaces(watch, signal));
            setFaces(rows);
            const missing = new Map(rows.flatMap(row => row.id && !row.preview ? [[row.id, row.name]] : []));
            if (!missing.size) return;

            const candidates = [snapshot.current?.scene ?? scene];
            try {
                candidates.push(...listSavedDesigns().designs.map(({ document }) => document.scene));
            } catch {
                // The open design can still provide a preview if the library is unavailable.
            }
            const tried = new Set<string>();
            for (const candidate of candidates) {
                if (signal.aborted || !missing.size) break;
                if (!bluetoothProducts[candidate.device]?.includes(watch.product) ||
                    !Array.from(missing.values()).includes(candidate.name.trim())) continue;
                const key = JSON.stringify(candidate);
                if (tried.has(key)) continue;
                tried.add(key);
                try {
                    const mapping = await identifyWatchDesign(candidate, signal);
                    const id = mapping.applicationId;
                    if (!id || !missing.has(id)) continue;
                    const preview = await rememberWirelessFacePreview(id, mapping, signal);
                    if (!preview || signal.aborted) continue;
                    missing.delete(id);
                    setFaces(current => current?.map(row => row.id === id ? { ...row, preview } : row));
                } catch {
                    // One unavailable font or invalid design does not affect the installed list.
                }
            }
        });
    }

    function removeFace(watch: RememberedWatch, face: InstalledWatchFace, label: string) {
        const { id } = face;
        if (!id || operation.current || !window.confirm(`Remove “${label}” from ${watch.name}?`)) return;
        void run({ label: 'Removing watch face…', kind: 'remove' }, async (signal) => {
            setFaces(withWirelessFacePreviews(await removeWirelessFace(watch, id, signal)));
            setRemoved(`Removed “${label}” from the watch.`);
        });
    }

    const candidate = watches?.find((watch) => watch.id === selected);
    const summary = result && (result.face === 'listed'
        ? `Transferred. A face named “${result.designName}” is in the watch’s app list. Check the watch-face picker.`
        : `Transferred. Installation is unconfirmed. Check the watch-face picker for “${result.designName}”.`);
    const progress = activity?.kind === 'send' && <div className="wireless-progress">
        <div className="wireless-progress-label">
            <span role="status">{activity.label}</span>
            {activity.percent !== undefined && <span aria-hidden="true">{activity.percent}%</span>}
        </div>
        <div className="wireless-progress-track" role="progressbar" aria-label="Send to watch"
            aria-valuenow={activity.percent} data-indeterminate={activity.percent === undefined}
            style={{ '--progress': `${activity.percent ?? 0}%` } as CSSProperties}>
            <span />
        </div>
        {canCancel && <button type="button" className="wireless-cancel" onClick={cancelSend}>Cancel send</button>}
    </div>;

    const feedback = (activity || summary || error || cancelled || removed) && <FileActionFeedback inline={dialogueOpen} error={!!error}
        dismiss={activity ? undefined : () => { setResult(undefined); setError(''); setCancelled(''); setRemoved(''); }}>
        {activity?.kind === 'send' && progress}
        {activity && activity.kind !== 'send' && <p role="status">{activity.label}</p>}
        {!activity && (summary || cancelled || removed) && <p role="status">{summary || cancelled || removed}</p>}
        {error && <p role="alert">{error}</p>}
    </FileActionFeedback>;

    return <div className="wireless-sync">
        <button type="button" className="workspace-file-button wireless-send" onClick={clickSend}
            disabled={!!busy || disabled} aria-haspopup={canSend ? undefined : 'dialog'}
            aria-expanded={canSend ? undefined : dialogueOpen}>Send to watch</button>
        {remembered && <button type="button" className="workspace-file-button wireless-settings" disabled={!!busy}
            onClick={() => { snapshot.current = structuredClone({ scene, grid, layout }); open(); }} aria-label="Manage watch"
            aria-haspopup="dialog" aria-expanded={dialogueOpen} data-tooltip="Manage watch">⋯</button>}
        {!dialogueOpen && feedback}
        <dialog ref={dialogue} className="design-name-dialog wireless-dialog" aria-labelledby={title}
            onCancel={(event) => {
                if (!canCancel) return;
                event.preventDefault();
                cancelSend();
            }} onClose={() => {
                if (activity?.kind === 'faces') operation.current?.abort();
                setDialogueOpen(false);
            }}>
            <header className="wireless-dialog-header">
                <h2 id={title}>{changingWatch && setup ? "Change watch" : "Send to watch"}</h2>
                <button type="button" aria-label="Close" onClick={() => dialogue.current?.close()}>×</button>
            </header>
            {!supported && <p>Use Export Garmin for {watchNames[scene.device]}.</p>}
            {remembered && !setup && <div className="wireless-watch">
                <strong>{remembered.name}</strong>
                <span>Firmware {remembered.firmware}</span>
            </div>}
            {remembered && supported && !canSend && !setup && <p>The saved watch differs from this design’s target model.</p>}
            {setup && <>
                <p>On the watch, hold <strong>{scene.device === "fr165m" ? "UP" : "MENU"}</strong> and select <strong>Connectivity → Phone → Pair Phone</strong>.</p>
                <p className="wireless-detail">Pairing with the Mac may replace your Garmin Connect pairing.</p>
                {remembered && <button type="button" disabled={!!busy}
                    onClick={() => remember()}>Forget saved watch</button>}
                {watches?.length === 0 && !busy && <p role="status">No watch found. Check Pair Phone and scan again. If it still doesn’t appear, temporarily turn off Bluetooth on your phone.</p>}
                {!!watches?.length && <fieldset>
                    <legend>Nearby watches</legend>
                    {watches.map((watch) => <label key={watch.id}>
                        <input type="radio" name={title} value={watch.id} checked={watch.id === selected} disabled={!!busy}
                            onChange={() => setSelected(watch.id)} />
                        <span>{watch.name}{watches.filter(({ name }) => name === watch.name).length > 1 && ` · ${watch.id.slice(-4)}`}</span>
                    </label>)}
                </fieldset>}
            </>}
            {dialogueOpen && feedback}
            {!setup && remembered && <section className="wireless-faces" aria-labelledby={`${title}-faces`}>
                <div className="wireless-faces-header">
                    <h3 id={`${title}-faces`}>Installed watch faces</h3>
                    <button type="button" disabled={busy} onClick={() => scanFaces(remembered)}>
                        {faces ? 'Refresh' : 'Scan designs'}
                    </button>
                </div>
                {faces && (faces.length ? <>
                    <p className="wireless-faces-count" role="status">
                        {faces.length === 1 ? '1 face' : `${faces.length} faces`}
                    </p>
                    <ul role="list" aria-labelledby={`${title}-faces`}
                        aria-busy={activity?.kind === 'faces' || activity?.kind === 'remove'}>
                        {faces.map((face, index) => {
                            const sameName = faces.filter(({ name }) => name === face.name);
                            const sameID = faces.filter(({ id }) => id === face.id);
                            const fullID = sameName.length > 1 ? face.id : undefined;
                            const suffix = fullID?.slice(-8);
                            const displayID = suffix && sameName.filter(({ id }) => id?.endsWith(suffix)).length === 1
                                ? suffix : fullID;
                            const label = fullID ? `${face.name} · ${fullID}` : face.name;
                            return <li key={face.id && sameID.length === 1 ? face.id : index}>
                                <div className="wireless-face-info">
                                    {face.preview && <img className="wireless-face-preview" src={face.preview} alt=""
                                        title="Design preview with sample data" width={40} height={40} />}
                                    <div className="wireless-face-name">
                                        <span>{face.name}</span>
                                        {displayID && <small title={fullID}>ID {displayID}</small>}
                                    </div>
                                </div>
                                {face.removable && sameID.length === 1 &&
                                    <button type="button" className="element-action-danger wireless-face-remove" disabled={busy}
                                        aria-label={`Remove ${label} from watch`}
                                        onClick={() => removeFace(remembered, face, label)}>Remove</button>}
                            </li>;
                        })}
                    </ul>
                </> : <p className="wireless-faces-empty" role="status">No installed Connect IQ watch faces found.</p>)}
            </section>}
            <div className="design-name-actions wireless-dialog-actions">
                {setup && remembered && <button type="button" disabled={!!busy}
                    onClick={() => { setChangingWatch(false); setWatches(undefined); setSelected(''); }}>Back</button>}
                {setup && <button ref={scanButton} type="button" className={watches?.length ? undefined : 'design-primary'}
                    disabled={!!busy} onClick={scan}>{watches ? 'Scan again' : 'Scan for watch'}</button>}
                {setup && !!watches?.length && <button type="button" className="design-primary"
                    disabled={!!busy || disabled || !candidate}
                    onClick={() => { if (snapshot.current && candidate) send(snapshot.current, candidate, true); }}>
                    Pair and send
                </button>}
                {!setup && !canSend && <button type="button" className={!supported ? 'design-primary' : undefined}
                    disabled={disabled || busy} onClick={chooseTarget}>Choose target watch</button>}
                {!setup && supported && remembered && <>
                    <button type="button" disabled={!!busy} onClick={() => {
                        setChangingWatch(true);
                        setFaces(undefined);
                        setResult(undefined);
                        setError('');
                        setCancelled('');
                    }}>Change watch</button>
                    {canSend && <button type="button" className="design-primary" disabled={!!busy || disabled}
                        onClick={() => { if (snapshot.current) send(snapshot.current, remembered, false); }}>Send design</button>}
                </>}
            </div>
        </dialog>
    </div>;
}
