import { randomBytes } from 'node:crypto';
import { devices, type Device } from '../shared/scene.ts';
import wirelessDevices from '../shared/wireless-devices.json' with { type: 'json' };
import type { WirelessStatus, WirelessWatchStatus } from '../shared/wireless-sync.ts';
import { callBridge, GarminError } from './bridge.ts';

const supportedDevices = wirelessDevices.filter((device): device is Device => Object.hasOwn(devices, device));
const emptyStatus: WirelessWatchStatus = { device: null, pairingId: null, connected: false, latestRevision: 0, appliedRevision: 0, rejectedRevision: 0 };
const pairingId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export const wirelessActions = ['status', 'install', 'send', 'unpair'] as const;
export type WirelessAction = typeof wirelessActions[number];

interface RelayConfig { origin: string; adminPort: number; adminToken: string; }
interface Installer { application: string; device: Device; }

function relayConfig(): RelayConfig | undefined {
    const { DEETS_WIRELESS_URL: url, DEETS_RELAY_ADMIN_TOKEN: adminToken, DEETS_RELAY_ADMIN_PORT: port = '8787' } = process.env;
    if (!url || !adminToken) return;
    const adminPort = Number(port);
    if (!/^\d{1,5}$/.test(port) || adminPort < 1 || adminPort > 65535 || !/^(?:[A-Za-z0-9_-]{43}|[a-fA-F0-9]{64})$/.test(adminToken))
        throw new GarminError('Check the local relay admin port and token in the editor environment.');
    let origin: URL;
    try { origin = new URL(url); }
    catch { throw new GarminError('Set DEETS_WIRELESS_URL to the HTTPS relay origin reachable by the phone.'); }
    const hostname = origin.hostname.replace(/\.$/, '');
    if (origin.protocol !== 'https:' || origin.origin.length > 255 || origin.pathname !== '/' || origin.search || origin.hash ||
        origin.username || origin.password || hostname.endsWith('.localhost') || hostname.startsWith('127.') ||
        ['localhost', '[::1]', '0.0.0.0', '[::]'].includes(hostname))
        throw new GarminError('Set DEETS_WIRELESS_URL to the HTTPS relay origin reachable by the phone.');
    return { origin: origin.origin, adminPort, adminToken };
}

async function relayRequest(config: RelayConfig, path: string, method: string, data?: unknown): Promise<WirelessWatchStatus> {
    let response: Response;
    let value: unknown;
    try {
        response = await fetch(`http://127.0.0.1:${config.adminPort}${path}`, {
            method,
            headers: { Authorization: `Bearer ${config.adminToken}`, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
            body: data === undefined ? undefined : JSON.stringify(data),
            redirect: 'error',
            signal: AbortSignal.timeout(5000),
        });
        value = await response.json();
    } catch {
        throw new GarminError('The local relay is unavailable. Check that it is running and try again.');
    }
    if (!response.ok) {
        if (response.status === 401 || response.status === 403)
            throw new GarminError('The relay refused the admin token. Check that the editor and relay use the same token.');
        const error = (value as { error?: unknown } | null)?.error;
        throw new GarminError(typeof error === 'string' && error.length <= 250 ? error : 'The relay rejected the request.');
    }
    const status = value as Partial<WirelessWatchStatus> | null;
    if (!status || (status.device !== null && (typeof status.device !== 'string' || !Object.hasOwn(devices, status.device))) ||
        (status.device === null ? status.pairingId !== null : typeof status.pairingId !== 'string' || !pairingId.test(status.pairingId)) ||
        typeof status.connected !== 'boolean' || !revision(status.latestRevision) ||
        !revision(status.appliedRevision) || status.appliedRevision > status.latestRevision ||
        !revision(status.rejectedRevision) || status.rejectedRevision > status.latestRevision)
        throw new GarminError('The local relay returned an invalid status.');
    return {
        device: status.device, pairingId: status.pairingId ?? null, connected: status.connected,
        latestRevision: status.latestRevision, appliedRevision: status.appliedRevision, rejectedRevision: status.rejectedRevision,
    };
}

function revision(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export async function wirelessOperation(
    action: WirelessAction,
    payload: Record<string, unknown>,
    compile: (operation: () => Promise<Installer>) => Promise<Installer>,
): Promise<WirelessStatus | Installer> {
    const config = relayConfig();
    const status = (watch: WirelessWatchStatus): WirelessStatus => ({
        ...watch, configured: config !== undefined, supportedDevices,
    });
    if (action === 'status' && Object.keys(payload).length === 0)
        return status(config ? await relayRequest(config, '/v1/status', 'GET') : emptyStatus);
    if (!config) throw new GarminError('Configure the wireless relay in the editor environment first.');
    if (action === 'install' && Object.keys(payload).length === 1 && typeof payload.device === 'string') {
        if (!supportedDevices.includes(payload.device as Device))
            throw new GarminError('This target lacks the graphics support required for wireless sync. Use Garmin export over USB.');
        const existing = await relayRequest(config, '/v1/status', 'GET');
        if (existing.pairingId) throw new GarminError('Unpair the current watch before creating another installer.');
        const device = payload.device;
        const watchToken = randomBytes(32).toString('base64url');
        const installer = await compile(() => callBridge<Installer>('wireless-install', { device, relay: config.origin, watchToken }));
        await relayRequest(config, '/v1/pair', 'PUT', { device, watchToken });
        return installer;
    }
    if (typeof payload.pairingId !== 'string' || !pairingId.test(payload.pairingId))
        throw new GarminError('A valid watch pairing is required.');
    if (action === 'unpair' && Object.keys(payload).length === 1)
        return status(await relayRequest(config, `/v1/pair?pairingId=${payload.pairingId}`, 'DELETE'));
    if (action === 'send' && Object.keys(payload).length === 3 && 'scene' in payload && typeof payload.mapping === 'string') {
        const { device, chunks } = await callBridge<{ device: Device; chunks: string[] }>('wireless-payload', { scene: payload.scene, mapping: payload.mapping });
        return status(await relayRequest(config, '/v1/design', 'POST', { device, pairingId: payload.pairingId, chunks }));
    }
    throw new GarminError('The wireless request has unsupported or missing fields.');
}
