import { useEffect, useId, useRef, useState } from 'react';
import type { Scene } from '../../shared/scene.ts';
import type { WirelessStatus } from '../../shared/wireless-sync.ts';
import { getWirelessStatus, installWirelessFace, sendWirelessDesign, unpairWirelessFace } from './api.ts';
import { downloadFile } from './download-file.ts';
import { watchNames } from './watch-names.ts';
import './SendToWatch.css';

function watchStatus(status: WirelessStatus | undefined): string {
    if (!status?.device) return '';
    if (status.latestRevision > status.appliedRevision)
        return status.rejectedRevision === status.latestRevision ? 'Rejected on watch' : 'Waiting for watch';
    if (status.latestRevision > 0 && status.appliedRevision === status.latestRevision) return 'Applied on watch';
    return status.connected ? 'Watch paired' : 'Waiting for watch to connect';
}

function errorMessage(failure: unknown): string {
    return failure instanceof Error ? failure.message : 'The wireless operation could not complete. Try again.';
}

export function SendToWatch({ scene, disabled }: { scene: Scene; disabled: boolean }) {
    const dialogue = useRef<HTMLDialogElement>(null);
    const operation = useRef(false);
    const title = useId();
    const [dialogueOpen, setDialogueOpen] = useState(false);
    const [status, setStatus] = useState<WirelessStatus>();
    const [statusError, setStatusError] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState('');
    const [installerDownloaded, setInstallerDownloaded] = useState(false);
    const [confirmUnpair, setConfirmUnpair] = useState(false);

    useEffect(() => {
        if (busy) return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        async function poll() {
            try {
                const next = await getWirelessStatus(controller.signal);
                if (controller.signal.aborted || operation.current) return;
                setStatus(next);
                setStatusError('');
                if (!next.device || next.connected) setInstallerDownloaded(false);
            } catch (failure) {
                if (controller.signal.aborted || operation.current) return;
                setStatusError(errorMessage(failure));
            }
            timer = setTimeout(() => void poll(), 8000);
        }
        void poll();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [busy]);

    async function run(message: string, execute: () => Promise<void>) {
        if (operation.current) return;
        operation.current = true;
        setBusy(message);
        setError('');
        try { await execute(); }
        catch (failure) { setError(errorMessage(failure)); }
        finally { operation.current = false; setBusy(''); }
    }

    const pairingId = status?.pairingId;
    const matches = status?.device === scene.device;
    const supported = status?.supportedDevices.includes(scene.device);
    const canSend = matches && !!supported && !!pairingId && !statusError;

    function open() {
        setError('');
        setConfirmUnpair(false);
        dialogue.current?.showModal();
        setDialogueOpen(true);
    }

    function send() {
        if (!canSend || !pairingId) { open(); return; }
        void run('Preparing design…', async () => {
            const next = await sendWirelessDesign(scene, pairingId);
            setStatus(next);
        });
    }

    function install() {
        const device = scene.device;
        void run('Compiling installer…', async () => {
            const program = await installWirelessFace(device);
            downloadFile(program, `DeetsWireless-${device}.prg`);
            setInstallerDownloaded(true);
        });
    }

    function unpair() {
        if (!pairingId) return;
        void run('Unpairing…', async () => {
            setStatus(await unpairWirelessFace(pairingId));
            setConfirmUnpair(false);
            setInstallerDownloaded(false);
        });
    }

    const transferStatus = statusError ? (status?.device ? 'Relay unavailable' : '') : watchStatus(status);
    const rejected = transferStatus === 'Rejected on watch';
    return <div className="wireless-sync">
        <button type="button" className="workspace-file-button wireless-send" onClick={send}
            disabled={!!busy || (canSend && disabled)} aria-haspopup={canSend ? undefined : 'dialog'} aria-expanded={canSend ? undefined : dialogueOpen}>Send to watch</button>
        {status?.device && <button type="button" className="workspace-file-button wireless-settings" onClick={open}
            aria-label="Manage watch pairing" aria-haspopup="dialog" aria-expanded={dialogueOpen} data-tooltip="Manage watch pairing">⋯</button>}
        <p className={rejected ? 'wireless-status rejected' : 'wireless-status'} role="status">{dialogueOpen ? '' : busy || transferStatus}</p>
        {error && !dialogueOpen && <div className="garmin-export-feedback"><p role="alert">{error}</p></div>}
        <dialog ref={dialogue} className="design-name-dialog wireless-dialog" aria-labelledby={title} onClose={() => setDialogueOpen(false)}>
            <h2 id={title}>Send to watch</h2>
            {!status && !statusError && <p role="status">Checking relay…</p>}
            {statusError && <p role="alert">{statusError}</p>}
            {status && supported && !status.configured && <p>Start the HTTPS relay and the local editor with the wireless settings in <code>docs/wireless-sync.md</code>, then reopen the editor.</p>}
            {status && !supported && <p>{watchNames[scene.device]} lacks the graphics support required for wireless sync. Use Garmin export over USB.</p>}
            {status?.configured && supported && !status.device && !installerDownloaded && <p>Pair {watchNames[scene.device]} and download its reusable installer. Copy the <code>.prg</code> file to <code>GARMIN/APPS</code> by USB, then select Deets Wireless as the active watch face.</p>}
            {installerDownloaded && <p>Installer download started. Copy it to <code>GARMIN/APPS</code> by USB, eject the watch and select Deets Wireless. Keep Garmin Connect connected to the watch.</p>}
            {status?.device && <>
                <p>{status.connected ? 'Paired with' : 'Installer created for'} {watchNames[status.device]}.</p>
                {!matches && supported && <p>Choose {watchNames[status.device]} as the canvas target to send this design.</p>}
                <p>{transferStatus}{status.latestRevision > 0 ? ` · Revision ${status.latestRevision}` : ''}</p>
                {rejected && <p role="alert">The face kept its previous design. Send a simpler design or use Garmin export over USB.</p>}
                {!rejected && status.latestRevision > status.appliedRevision && <p>The active face checks through Garmin Connect about every five minutes and keeps its previous design during transfer.</p>}
            </>}
            {confirmUnpair && <p>Unpairing stops future updates. Keep the current face installed to continue using its last design offline.</p>}
            {busy && <p role="status">{busy}</p>}
            {error && <p role="alert">{error}</p>}
            <div className="design-name-actions">
                <button type="button" onClick={() => dialogue.current?.close()}>Close</button>
                {status?.configured && !status.device && supported && !installerDownloaded && <button type="button" className="design-primary" disabled={!!busy || !!statusError}
                    onClick={install}>Pair and download installer</button>}
                {pairingId && <button type="button" className="element-action-danger" disabled={!!busy || !!statusError}
                    onClick={confirmUnpair ? unpair : () => setConfirmUnpair(true)}>{confirmUnpair ? 'Confirm unpair' : 'Unpair watch'}</button>}
            </div>
        </dialog>
    </div>;
}
