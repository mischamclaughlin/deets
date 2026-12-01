import type { WatchMapping } from '../../shared/scene.ts';
import { isWatchFaceID, type InstalledWatchFace } from '../../shared/wireless-sync.ts';
import { paintWatch } from './raster.ts';

const storageKey = 'deets-wireless-face-previews-v1';
const previewSize = 96;
const cacheLimit = 48;
const imageLimit = 32_768;

function readPreviews(): Record<string, string> {
    try {
        const cached: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
        if (!cached || typeof cached !== 'object' || Array.isArray(cached)) return {};
        return Object.fromEntries(Object.entries(cached).filter(([id, image]) =>
            isWatchFaceID(id) && typeof image === 'string' && image.length <= imageLimit &&
            image.startsWith('data:image/png;base64,')));
    } catch {
        return {};
    }
}

export function withWirelessFacePreviews(faces: InstalledWatchFace[]) {
    const previews = readPreviews();
    return faces.map(face => ({ ...face, preview: face.id ? previews[face.id] : undefined }));
}

export async function rememberWirelessFacePreview(id: string, mapping: WatchMapping, signal?: AbortSignal) {
    if (!isWatchFaceID(id) || signal?.aborted) return;
    try {
        const frame = document.createElement('canvas');
        const activeSignal = signal ?? new AbortController().signal;
        await paintWatch(frame, mapping, activeSignal);
        if (activeSignal.aborted) return;

        const image = document.createElement('canvas');
        image.width = image.height = previewSize;
        const context = image.getContext('2d');
        if (!context) return;
        context.drawImage(frame, 0, 0, previewSize, previewSize);
        const url = image.toDataURL('image/png');
        if (url.length > imageLimit || !url.startsWith('data:image/png;base64,')) return;
        const previews = readPreviews();
        delete previews[id];
        previews[id] = url;
        const recent = Object.entries(previews).slice(-cacheLimit);
        localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(recent)));
    } catch {
        // Preview rendering and storage are optional after the watch confirms transfer.
    }
}
