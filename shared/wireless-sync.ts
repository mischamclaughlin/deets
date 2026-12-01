import type { Device } from './scene.ts';

export const bluetoothProducts: Partial<Record<Device, readonly number[]>> = {
    epix2pro42mm: [4312],
    epix2pro47mm: [4313],
    epix2pro51mm: [4314, 4542, 4556],
    fr165m: [4433],
};

export interface NearbyWatch {
    id: string;
    name: string;
}

export interface RememberedWatch extends NearbyWatch {
    product: number;
    unit: number;
    firmware: string;
}

export interface InstalledWatchFace {
    name: string;
    id?: string;
    removable: boolean;
}

export function isWatchFaceID(id: unknown): id is string {
    return typeof id === 'string' && /^[a-f0-9]{32}$/.test(id) && /[1-9a-f]/.test(id);
}

export function isInstalledFaceList(value: unknown): value is InstalledWatchFace[] {
    return Array.isArray(value) && value.every((face: Partial<InstalledWatchFace> | null) =>
        face && typeof face.name === 'string' && typeof face.removable === 'boolean' &&
        (face.id === undefined ? !face.removable : isWatchFaceID(face.id)));
}

export type WirelessEvent =
    | { phase: 'connecting' | 'compiling' | 'checking' }
    | { phase: 'transferring'; bytes: number; total: number }
    | { phase: 'connected'; watch: RememberedWatch }
    | { phase: 'complete'; syncAcknowledged: boolean; designName: string; applicationId?: string; face?: 'listed' | 'missing' }
    | { phase: 'error'; message: string };
