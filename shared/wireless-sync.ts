import type { Device } from './scene.ts';

export interface WirelessWatchStatus {
    device: Device | null;
    pairingId: string | null;
    connected: boolean;
    latestRevision: number;
    appliedRevision: number;
    rejectedRevision: number;
}

export interface WirelessStatus extends WirelessWatchStatus {
    configured: boolean;
    supportedDevices: Device[];
}
