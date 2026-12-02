import { execFile, spawn } from 'node:child_process';
import { mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Device } from '../shared/scene.ts';
import { bluetoothProducts, isInstalledFaceList, isWatchFaceID } from '../shared/wireless-sync.ts';
import type { NearbyWatch, RememberedWatch, WirelessEvent } from '../shared/wireless-sync.ts';
import { callBridge, GarminError } from './bridge.ts';

const exec = promisify(execFile);
const source = fileURLToPath(new URL('../mac/watch-sender/', import.meta.url));
const buildDirectory = fileURLToPath(new URL('../.deets-bluetooth/', import.meta.url));
const binary = join(buildDirectory, 'Deets Watch Sender.app', 'Contents', 'MacOS', 'DeetsWatchSender');
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const privateEnvironment = { PATH: '/usr/bin:/bin' };

type Compiler = <T>(work: () => Promise<T>) => Promise<T>;
type Report = (event: WirelessEvent) => void;
export interface WirelessTransport {
    build: () => Promise<void>;
    start: (args: string[], signal: AbortSignal) => {
        exit: Promise<number | null>;
        events: () => AsyncIterable<{ event: string; value: unknown }>;
        sendProgramme: (programme: Buffer) => void;
        dispose: () => Promise<void>;
    };
}

async function buildSender() {
    if (process.platform !== 'darwin') throw new GarminError('Bluetooth sending requires macOS.');
    const files = await readdir(source);
    const stamps = await Promise.all(files.map((name) => stat(join(source, name))));
    const previous = await stat(binary).catch(() => undefined);
    if (previous && stamps.every((file) => file.mtimeMs <= previous.mtimeMs)) return;
    try {
        await mkdir(buildDirectory, { recursive: true, mode: 0o700 });
        await exec('/bin/sh', [join(source, 'build.sh'), buildDirectory], { env: privateEnvironment, timeout: 90_000 });
    } catch {
        throw new GarminError('The Mac Bluetooth sender could not build. Check that Xcode Command Line Tools are available, then retry.');
    }
}

function startSender(args: string[], signal: AbortSignal) {
    signal.throwIfAborted();
    // The helper receives the selected peripheral and the finished PRG on stdin.
    const child = spawn(binary, args, { env: privateEnvironment, stdio: ['pipe', 'pipe', 'ignore'] });
    const exit = new Promise<number | null>((resolve) => {
        child.once('error', () => resolve(null));
        child.once('close', resolve);
    });
    child.stdin.on('error', () => undefined);
    let stopping = false;
    let forceStop: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
        if (stopping || child.exitCode !== null || child.signalCode !== null) return;
        stopping = true;
        if (child.kill()) forceStop = setTimeout(() => child.kill('SIGKILL'), 3_000);
    };
    void exit.then(() => clearTimeout(forceStop));
    signal.addEventListener('abort', stop, { once: true });
    const timeout = setTimeout(stop, 12 * 60_000);
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });

    return {
        sendProgramme: (programme: Buffer) => { child.stdin.end(programme); },
        exit,
        async *events() {
            for await (const line of lines) {
                signal.throwIfAborted();
                const message = JSON.parse(line) as { event: string; value: unknown };
                if (message.event === 'error' && typeof message.value === 'string') {
                    throw new GarminError(message.value);
                }
                yield message;
            }
        },
        async dispose() {
            clearTimeout(timeout);
            signal.removeEventListener('abort', stop);
            lines.close();
            stop();
            await exit;
        },
    };
}

function nearbyWatch(value: unknown): value is NearbyWatch {
    if (!value || typeof value !== 'object') return false;
    const entry = value as Partial<NearbyWatch>;
    return typeof entry.id === 'string' && uuid.test(entry.id) && typeof entry.name === 'string' && entry.name.length <= 80;
}

function watchIdentity(value: unknown): value is Pick<RememberedWatch, 'product' | 'unit' | 'firmware'> {
    if (!value || typeof value !== 'object') return false;
    const entry = value as Partial<RememberedWatch>;
    return Number.isInteger(entry.product) && typeof entry.unit === 'number' && Number.isInteger(entry.unit) && entry.unit > 0 && entry.unit <= 0xffffffff &&
        typeof entry.firmware === 'string' && /^\d{1,3}\.\d{2}$/.test(entry.firmware);
}

function closedSender() {
    return new GarminError('The Mac Bluetooth sender closed before reporting a result. Check Bluetooth access in System Settings, then retry.');
}

export const wirelessActions = ['scan', 'send', 'faces', 'remove'] as const;

export function createWirelessSender(compile: Compiler, transport: WirelessTransport = { build: buildSender, start: startSender }) {
    let running: { signal: AbortSignal; drained: Promise<void> } | undefined;
    let discovered = new Map<string, NearbyWatch>();
    let scanTime = 0;

    async function run<T>(signal: AbortSignal, operation: () => Promise<T>) {
        // An immediate retry may arrive while the cancelled helper is still
        // giving up its Bluetooth connection and compile lock.
        while (running?.signal.aborted) await running.drained;
        signal.throwIfAborted();
        if (running) throw new GarminError('A Bluetooth watch operation is already running. Try again when it finishes.');
        let release!: () => void;
        const drained = new Promise<void>(resolve => { release = resolve; });
        running = { signal, drained };
        try {
            await transport.build();
            signal.throwIfAborted();
            return await operation();
        } finally {
            running = undefined;
            release();
        }
    }

    return {
        scan(signal: AbortSignal) {
            return run(signal, async () => {
                const sender = transport.start(['scan'], signal);
                try {
                    let watches: NearbyWatch[] | undefined;
                    for await (const { event, value } of sender.events()) {
                        if (event === 'watches' && Array.isArray(value) && value.every(nearbyWatch)) watches = value;
                    }
                    if (await sender.exit !== 0 || !watches) throw closedSender();
                    discovered = new Map(watches.map((watch) => [watch.id, watch]));
                    scanTime = Date.now();
                    return watches;
                } finally {
                    await sender.dispose();
                }
            });
        },
        async installedFaces(action: 'faces' | 'remove', payload: Record<string, unknown>, signal: AbortSignal) {
            const { watch, faceID } = payload;
            const allowed = action === 'remove' ? ['watch', 'faceID'] : ['watch'];
            if (Object.keys(payload).some((key) => !allowed.includes(key)) || !nearbyWatch(watch) ||
                !watchIdentity(watch) || !Object.values(bluetoothProducts).some((products) => products.includes(watch.product))) {
                throw new GarminError('Choose a remembered Bluetooth watch to manage its installed faces.');
            }
            if (action === 'remove' && !isWatchFaceID(faceID)) {
                throw new GarminError('Choose a valid installed watch-face ID.');
            }
            return run(signal, async () => {
                const args: string[] = [action, watch.id, String(watch.product), String(watch.unit)];
                if (typeof faceID === 'string') args.push(faceID);
                const sender = transport.start(args, signal);
                try {
                    let faces;
                    for await (const { event, value } of sender.events()) {
                        if (event === 'faces' && isInstalledFaceList(value)) faces = value;
                    }
                    if (await sender.exit !== 0 || !faces) throw closedSender();
                    signal.throwIfAborted();
                    return faces;
                } finally {
                    await sender.dispose();
                }
            });
        },
        async send(payload: Record<string, unknown>, report: Report, signal: AbortSignal) {
            if (Object.keys(payload).some((key) => !['scene', 'mapping', 'grid', 'layout', 'watch', 'pair'].includes(key)) ||
                typeof payload.mapping !== 'string' || !/^[a-f0-9]{64}$/.test(payload.mapping) ||
                !payload.scene || typeof payload.scene !== 'object' || !nearbyWatch(payload.watch) ||
                typeof payload.pair !== 'boolean' || (!payload.pair && !watchIdentity(payload.watch))) {
                throw new GarminError('Choose a mapped design and a Bluetooth watch.');
            }
            const watch = payload.watch;
            const pair = payload.pair;
            const { device, name } = payload.scene as { device?: Device; name?: string };
            if (typeof name !== 'string' || !name.trim()) {
                throw new GarminError('Give the design a name before sending.');
            }
            const designName = name.trim();
            const target = device && Object.hasOwn(bluetoothProducts, device) ? bluetoothProducts[device] : undefined;
            if (!target) throw new GarminError('Select a watch model that supports Bluetooth sending.');
            if (pair && (Date.now() - scanTime > 5 * 60_000 || discovered.get(watch.id)?.name !== watch.name)) {
                throw new GarminError('Scan again and select your watch from the results.');
            }
            await run(signal, async () => {
                report({ phase: 'connecting' });
                const unit = watchIdentity(watch) ? watch.unit : undefined;
                const sender = transport.start(['send', watch.id, target.join(','), pair ? 'pair' : String(unit)], signal);
                try {
                    let total = 0;
                    let bytes = 0;
                    let applicationID: string | undefined;
                    let confirmation: Extract<WirelessEvent, { phase: 'complete' }> | undefined;
                    for await (const { event, value } of sender.events()) {
                        if (event === 'ready' && !total && watchIdentity(value)) {
                            if (!target.includes(value.product)) {
                                throw new GarminError(`The connected watch (product ${value.product}) does not match the editor target. Select the correct watch size and retry.`);
                            }
                            if (!pair && watchIdentity(watch) && (watch.unit !== value.unit || watch.product !== value.product)) {
                                throw new GarminError('The connected watch does not match the remembered watch. Choose your watch again.');
                            }
                            report({ phase: 'connected', watch: { id: watch.id, name: watch.name, ...value } });
                            report({ phase: 'compiling' });
                            const { scene, mapping, grid, layout } = payload;
                            const result = await compile(() => callBridge<{ application: string; applicationID: string; device: Device }>(
                                'wireless-export', { scene, mapping, grid, layout }, signal));
                            const programme = Buffer.from(result.application, 'base64');
                            if (result.device !== device || !programme.length || programme.length > 3_000_000 ||
                                !isWatchFaceID(result.applicationID)) {
                                throw new GarminError('The compiler returned an invalid programme for the selected watch.');
                            }
                            signal.throwIfAborted();
                            applicationID = result.applicationID;
                            total = programme.length;
                            report({ phase: 'transferring', bytes, total });
                            sender.sendProgramme(programme);
                        } else if (event === 'progress' && typeof value === 'number' && value > bytes && value <= total) {
                            bytes = value;
                            report({ phase: 'transferring', bytes, total });
                        } else if (event === 'phase' && value === 'checking') {
                            report({ phase: 'checking' });
                        } else if (event === 'result' && applicationID && bytes === total && value && typeof value === 'object' &&
                            'syncAcknowledged' in value && typeof value.syncAcknowledged === 'boolean') {
                            const ids = 'faceIDs' in value && Array.isArray(value.faceIDs) && value.faceIDs.every(isWatchFaceID)
                                ? value.faceIDs : undefined;
                            confirmation = {
                                phase: 'complete', syncAcknowledged: value.syncAcknowledged, designName,
                                ...(ids && { face: ids.includes(applicationID) ? 'listed' : 'missing' }),
                            };
                        }
                    }
                    if (await sender.exit !== 0 || !confirmation) throw closedSender();
                    signal.throwIfAborted();
                    report(confirmation);
                } finally {
                    await sender.dispose();
                }
            });
        },
    };
}
