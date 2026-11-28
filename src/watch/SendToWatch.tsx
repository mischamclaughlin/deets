import { useEffect, useId, useRef, useState } from 'react';
import type { Scene } from '../../shared/scene.ts';
import { bluetoothProducts } from '../../shared/wireless-sync.ts';
import type { NearbyWatch, RememberedWatch } from '../../shared/wireless-sync.ts';
import { discoverWatches, sendWirelessDesign } from './api.ts';
import { watchNames } from './watch-names.ts';
import './SendToWatch.css';

const watchPreference = 'deets-bluetooth-watch-v1';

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
    const [busy, setBusy] = useState('');
    const [result, setResult] = useState('');
    const [error, setError] = useState('');
    const supported = bluetoothProducts[scene.device];
    const canSend = !!remembered && !!supported?.includes(remembered.product);

    useEffect(() => () => operation.current?.abort(), []);

    async function run(message: string, execute: (signal: AbortSignal) => Promise<void>) {
        if (operation.current) return;
        const controller = new AbortController();
        operation.current = controller;
        setBusy(message);
        setError('');
        setResult('');
        try {
            await execute(controller.signal);
        } catch (failure) {
            if (!controller.signal.aborted) {
                setError(failure instanceof Error ? failure.message : 'The Bluetooth operation could not complete. Try again.');
            }
        } finally {
            operation.current = null;
            setBusy('');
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
        setResult('');
        setError('');
        dialogue.current?.showModal();
        setDialogueOpen(true);
    }

    function send(design: Scene, watch: NearbyWatch, pair: boolean) {
        void run('Checking the selected design…', (signal) => sendWirelessDesign(design, watch, pair, (event) => {
            switch (event.phase) {
            case 'connecting':
                setBusy(pair ? 'Connecting. Confirm the pairing code if prompted.' : 'Reconnecting to the watch…');
                break;
            case 'connected':
                remember(event.watch);
                break;
            case 'compiling':
                setBusy('Compiling the selected design…');
                break;
            case 'transferring':
                setBusy(`Sending to watch… ${Math.floor(100 * event.bytes / event.total)}%`);
                break;
            case 'complete':
                setResult(event.syncAcknowledged
                    ? 'Transfer acknowledged. On the watch, hold MENU, select Watch Face, use UP or DOWN to find Epix Canvas, press START and select Apply if needed.'
                    : 'All bytes acknowledged. The watch did not confirm sync completion. Check the face picker before retrying.');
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
        void run('Scanning for nearby epix Pro watches…', async (signal) => {
            setSelected('');
            setWatches(await discoverWatches(signal));
        });
    }

    const candidate = watches?.find((watch) => watch.id === selected);

    return <div className="wireless-sync">
        <button type="button" className="workspace-file-button wireless-send" onClick={clickSend}
            disabled={!!busy || disabled} aria-haspopup={canSend ? undefined : 'dialog'}
            aria-expanded={canSend ? undefined : dialogueOpen}>Send to watch</button>
        {remembered && <button type="button" className="workspace-file-button wireless-settings" disabled={!!busy}
            onClick={() => { snapshot.current = structuredClone(scene); open(); }} aria-label="Manage watch"
            aria-haspopup="dialog" aria-expanded={dialogueOpen} data-tooltip="Manage watch">⋯</button>}
        <div className="garmin-export-feedback">
            {!dialogueOpen && <p role="status">{busy || result}</p>}
            {!dialogueOpen && error && <p role="alert">{error}</p>}
        </div>
        <dialog ref={dialogue} className="design-name-dialog wireless-dialog" aria-labelledby={title}
            onClose={() => setDialogueOpen(false)}>
            <h2 id={title}>Send to watch</h2>
            {!supported && <p>Bluetooth sending is available for epix Pro (Gen 2). Use Export Garmin for {watchNames[scene.device]}.</p>}
            {remembered && <p>Remembered watch: {remembered.name}, firmware {remembered.firmware}.
                {!canSend && supported && ' Select the matching target to send to this watch.'}</p>}
            {supported && <>
                <p>Turn off the phone. On the watch, hold MENU and select Connectivity → Phone → Pair Phone. Then scan and select your watch.</p>
                <p>A new pairing may replace the watch’s existing phone pairing. Continue only if you’re happy to pair the phone again later.</p>
                {watches?.length === 0 && <p role="status">No epix Pro found. Bring the watch close, check pairing mode and scan again.</p>}
                {!!watches?.length && <fieldset>
                    <legend>Nearby watches</legend>
                    {watches.map((watch) => <label key={watch.id}>
                        <input type="radio" name={title} value={watch.id} checked={watch.id === selected} disabled={!!busy}
                            onChange={() => setSelected(watch.id)} /> {watch.name} · {watch.id.slice(-4)}
                    </label>)}
                </fieldset>}
            </>}
            <p role="status">{busy || result}</p>
            {error && <p role="alert">{error}</p>}
            <div className="design-name-actions">
                <button type="button" onClick={() => dialogue.current?.close()}>Close</button>
                {remembered && <button type="button" disabled={!!busy} onClick={() => remember()}>Forget in Deets</button>}
                {supported && <button type="button" disabled={!!busy} onClick={scan}>{watches ? 'Scan again' : 'Scan for watch'}</button>}
                {candidate && <button type="button" className="design-primary" disabled={!!busy || disabled}
                    onClick={() => { if (snapshot.current) send(snapshot.current, candidate, true); }}>Pair and send</button>}
            </div>
        </dialog>
    </div>;
}
