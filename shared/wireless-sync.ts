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

export type WirelessEvent =
    | { phase: 'connecting' | 'compiling' | 'checking' }
    | { phase: 'transferring'; bytes: number; total: number }
    | { phase: 'connected'; watch: RememberedWatch }
    | { phase: 'complete'; syncAcknowledged: boolean; designName: string; face?: 'listed' | 'missing' }
    | { phase: 'error'; message: string };
