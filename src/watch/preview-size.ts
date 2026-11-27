import type { Device } from "../../shared/scene.ts";

export const calibrationLineMm = 50;

// Garmin's display diameters, separate from the case sizes and pixel resolutions.
const displayDiameterMm: Record<Device, number> = {
    epix2pro42mm: 30.4,
    epix2pro47mm: 33.02,
    epix2pro51mm: 35.56,
    fr165m: 30.4,
};

export function realDisplayDiameter(device: Device, measuredWidth = calibrationLineMm) {
    return displayDiameterMm[device] * calibrationLineMm / measuredWidth;
}
