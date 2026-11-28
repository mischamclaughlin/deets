import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import type { Scene } from '../../shared/scene.ts';
import { bluetoothProducts } from '../../shared/wireless-sync.ts';
import type { NearbyWatch, RememberedWatch, WirelessEvent } from '../../shared/wireless-sync.ts';
import { discoverWatches, sendWirelessDesign } from './api.ts';
import { watchNames } from './watch-names.ts';
import './SendToWatch.css';

const watchPreference = 'deets-bluetooth-watch-v1';

interface WatchActivity {
    label: string;
    kind: 'scan' | 'send';
    percent?: number;
}

function storedWatch(): RememberedWatch | undefined {
    try {
        const watch = JSON.parse(localStorage.getItem(watchPreference) ?? 'null') as RememberedWatch | null;
        if (watch && typeof watch.id === 'string' && typeof watch.name === 'string' &&
            Number.isInteger(watch.product) && Number.isInteger(watch.unit) && typeof watch.firmware === 'string') return watch;
    } catch { /* Browser storage may be disabled. */ }
}

export function SendToWatch({ scene, disabled }: { scene: Scene; disabled: boolean }) {
    const dialogue = useRef<HTMLDialogElement>(null);
    const operation = useRef<AbortController>(null);
    const snapshot = useRef<Scene>(null);
    const title = useId();
    const [dialogueOpen, setDialogueOpen] = useState(false);
    const [remembered, setRemembered] = useState(storedWatch);
    const [watches, setWatches] = useState<NearbyWatch[]>();
    const [selected, setSelected] = useState('');
    const [activity, setActivity] = useState<WatchActivity>();
    const [result, setResult] = useState<Extract<WirelessEvent, { phase: 'complete' }>>();
    const [changingWatch, setChangingWatch] = useState(false);
    const [error, setError] = useState('');
    const supported = bluetoothProducts[scene.device];
    const canSend = !!remembered && !!supported?.includes(remembered.product);
    const busy = activity !== undefined;
    const setup = !!supported && (!remembered || changingWatch || !!watches?.length);

    useEffect(() => () => operation.current?.abort(), []);

    async function run(initial: WatchActivity, execute: (signal: AbortSignal) => Promise<void>) {
        if (operation.current) return;
        const controller = new AbortController();
        operation.current = controller;
        setActivity(initial);
        setError('');
        setResult(undefined);
        try {
            await execute(controller.signal);
        } catch (failure) {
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
        try {
            if (watch) localStorage.setItem(watchPreference, JSON.stringify(watch));
            else localStorage.removeItem(watchPreference);
        } catch { /* The watch can still be used for this session. */ }
    }

    function open() {
        setWatches(undefined);
        setSelected('');
        setChangingWatch(false);
        dialogue.current?.showModal();
        setDialogueOpen(true);
    }

    function send(design: Scene, watch: NearbyWatch, pair: boolean) {
        void run({ label: 'Preparing design…', kind: 'send' }, (signal) => sendWirelessDesign(design, watch, pair, (event) => {
            switch (event.phase) {
            case 'connecting':
                setActivity({ label: pair ? 'Connecting. Confirm the pairing code if prompted.' : 'Reconnecting to watch…', kind: 'send' });
                break;
            case 'connected':
                remember(event.watch);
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
                setChangingWatch(false);
                setWatches(undefined);
                setSelected('');
                break;
            }
        }, signal));
    }

    function clickSend() {
        const design = structuredClone(scene);
        snapshot.current = design;
        if (canSend && remembered) send(design, remembered, false);
        else open();
    }

    function scan() {
        void run({ label: 'Scanning for nearby epix Pro watches…', kind: 'scan' }, async (signal) => {
            setSelected('');
            setWatches(await discoverWatches(signal));
        });
    }

    const candidate = watches?.find((watch) => watch.id === selected);
    const summary = result && (result.face === 'listed'
        ? `The watch lists “${result.designName}”.`
        : result.face === 'missing'
            ? `The watch didn’t list “${result.designName}” after transfer.`
            : `“${result.designName}” transferred. Installation unconfirmed.`);
    const instructions = result && 'On the watch, hold MENU → Watch Face and look for the new design. Choose Apply if needed.';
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
    </div>;

    return <div className="wireless-sync">
        <button type="button" className="workspace-file-button wireless-send" onClick={clickSend}
            disabled={!!busy || disabled} aria-haspopup={canSend ? undefined : 'dialog'}
            aria-expanded={canSend ? undefined : dialogueOpen}>Send to watch</button>
        {remembered && <button type="button" className="workspace-file-button wireless-settings" disabled={!!busy}
            onClick={() => { snapshot.current = structuredClone(scene); open(); }} aria-label="Manage watch"
            aria-haspopup="dialog" aria-expanded={dialogueOpen} data-tooltip="Manage watch">⋯</button>}
        {!dialogueOpen && (activity || summary || error) && <div className="garmin-export-feedback wireless-feedback">
            {progress}
            {activity?.kind === 'scan' && <p role="status">{activity.label}</p>}
            {!activity && summary && <p role="status">{summary}</p>}
            {!activity && instructions && <p>{instructions}</p>}
            {error && <p role="alert">{error}</p>}
        </div>}
        <dialog ref={dialogue} className="design-name-dialog wireless-dialog" aria-labelledby={title}
            onClose={() => setDialogueOpen(false)}>
            <header className="wireless-dialog-header">
                <h2 id={title}>Send to watch</h2>
                <button type="button" aria-label="Close" onClick={() => dialogue.current?.close()}>×</button>
            </header>
            {!supported && <p>Use Export Garmin for {watchNames[scene.device]}.</p>}
            {remembered && !setup && <div className="wireless-watch">
                <strong>{remembered.name}</strong>
                <span>Firmware {remembered.firmware}</span>
            </div>}
            {remembered && supported && !canSend && !setup && <p>Select the matching watch size in the editor.</p>}
            {setup && <>
                <p>Turn off your phone. On the watch, hold <strong>MENU → Connectivity → Phone → Pair Phone</strong>.</p>
                <p className="wireless-detail">Pairing with the Mac may replace your Garmin Connect pairing.</p>
                {remembered && <button type="button" disabled={!!busy}
                    onClick={() => remember()}>Forget saved watch</button>}
                {watches?.length === 0 && !busy && <p role="status">No watch found. Check Pair Phone and scan again.</p>}
                {!!watches?.length && <fieldset>
                    <legend>Nearby watches</legend>
                    {watches.map((watch) => <label key={watch.id}>
                        <input type="radio" name={title} value={watch.id} checked={watch.id === selected} disabled={!!busy}
                            onChange={() => setSelected(watch.id)} />
                        <span>{watch.name}{watches.filter(({ name }) => name === watch.name).length > 1 && ` · ${watch.id.slice(-4)}`}</span>
                    </label>)}
                </fieldset>}
            </>}
            {dialogueOpen && (activity || summary) && <div className="wireless-result">
                {progress}
                {!progress && <strong role="status">{activity?.label || summary}</strong>}
                {!activity && instructions && <p className="wireless-detail">{instructions}</p>}
            </div>}
            {error && <p role="alert">{error}</p>}
            <div className="design-name-actions wireless-dialog-actions">
                {setup && remembered && <button type="button" disabled={!!busy}
                    onClick={() => { setChangingWatch(false); setWatches(undefined); setSelected(''); }}>Back</button>}
                {setup && <button type="button" className={watches?.length ? undefined : 'design-primary'}
                    disabled={!!busy} onClick={scan}>{watches ? 'Scan again' : 'Scan for watch'}</button>}
                {setup && !!watches?.length && <button type="button" className="design-primary"
                    disabled={!!busy || disabled || !candidate}
                    onClick={() => { if (snapshot.current && candidate) send(snapshot.current, candidate, true); }}>
                    Pair and send
                </button>}
                {!setup && remembered && <>
                    <button type="button" disabled={!!busy} onClick={() => {
                        setChangingWatch(true);
                        setResult(undefined);
                        setError('');
                    }}>Change watch</button>
                    {canSend && <button type="button" className="design-primary" disabled={!!busy || disabled}
                        onClick={() => { if (snapshot.current) send(snapshot.current, remembered, false); }}>Send design</button>}
                </>}
            </div>
        </dialog>
    </div>;
}
