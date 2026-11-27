import type { Device } from "../../shared/scene.ts";

type StrapFinish = {
    label: string;
    colour: readonly [number, number, number];
    texture?: (x: number, y: number, sideDistance: number) => number;
};

export const strapFinishes = {
    black: { label: "Black silicone", colour: [38, 38, 41] },
    stone: { label: "Stone silicone", colour: [193, 185, 171] },
    olive: { label: "Olive nylon", colour: [94, 102, 67], texture: nylonTexture },
    brown: { label: "Brown leather", colour: [145, 93, 62], texture: leatherTexture },
} as const satisfies Record<string, StrapFinish>;

export type PreviewStrap = "original" | keyof typeof strapFinishes;

export function isPreviewStrap(value: string): value is PreviewStrap {
    return value === "original" || Object.hasOwn(strapFinishes, value);
}

type StrapMask = {
    size: readonly [number, number];
    sides: readonly [number, number];
    top: number;
    bottom: number;
    curve: number;
};

// Bounds in the SDK artwork. The top and bottom limits trace the strap-to-case
// seams. On the 42 mm model they leave the metal adapters in the case artwork.
const strapMasks: Record<Device, StrapMask> = {
    epix2pro42mm: { size: [618, 849], sides: [169, 450], top: 63, bottom: 758, curve: 0 },
    epix2pro47mm: { size: [646, 887], sides: [192, 465], top: 147, bottom: 734, curve: 30 },
    epix2pro51mm: { size: [730, 1003], sides: [196, 536], top: 159, bottom: 813, curve: 29 },
    fr165m: { size: [565, 842], sides: [158, 408], top: 146, bottom: 688, curve: 27 },
};

function nylonTexture(x: number, y: number, sideDistance: number): number {
    const yarnWidth = 6;
    const warpOnTop = (Math.floor(x / yarnWidth) + Math.floor(y / yarnWidth)) % 2 === 0;
    const acrossYarn = (warpOnTop ? x : y) % yarnWidth / yarnWidth;
    const alongYarn = (warpOnTop ? y : x) % yarnWidth / yarnWidth;
    const weave = 15 * Math.sin(Math.PI * acrossYarn) * (0.65 + 0.35 * Math.sin(Math.PI * alongYarn)) - 7;
    // The woven edge runs lengthwise and is bound with a tighter thread.
    const binding = Math.max(0, 1 - sideDistance / 10);
    return weave * (1 - binding) + (7 * Math.sin(y * Math.PI / 3) - 10) * binding;
}

function leatherNoise(x: number, y: number): number {
    const seed = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca6b);
    const mixed = Math.imul(seed ^ (seed >>> 16), 0x7feb352d);
    return ((mixed ^ (mixed >>> 15)) & 255) / 255 - 0.5;
}

function leatherTexture(x: number, y: number, sideDistance: number): number {
    const grain = 11 * leatherNoise(Math.floor(x / 2), Math.floor(y / 2))
        + 6 * leatherNoise(Math.floor(x), Math.floor(y));
    const burnishedEdge = 14 * Math.max(0, 1 - sideDistance / 9);
    // A rounded dash across each stitch and a shallow shadow around the thread.
    const stitchLength = 18;
    const along = Math.max(0, Math.abs(y % stitchLength - stitchLength / 2) - 3);
    const across = sideDistance - 13;
    const distance = Math.hypot(across, along);
    const shadow = 20 * Math.max(0, Math.min(1, 3.7 - distance));
    const thread = 62 * Math.max(0, Math.min(1, 2.1 - distance));
    return grain - burnishedEdge - shadow + thread;
}

/** Refinish the visible strap while retaining its source silhouette and lighting. */
export function applyPreviewStrap(pixels: Uint8ClampedArray, width: number, height: number, device: Device, strap: PreviewStrap): void {
    if (strap === "original") return;
    const finish: StrapFinish = strapFinishes[strap];
    const mask = strapMasks[device];
    const scaleX = width / mask.size[0];
    const scaleY = height / mask.size[1];
    const [left, right] = mask.sides;

    for (let x = Math.ceil(left * scaleX); x < right * scaleX; x++) {
        const sourceX = x / scaleX;
        const sideDistance = Math.min(sourceX - left, right - sourceX);
        const edge = (2 * (sourceX - left) / (right - left) - 1) ** 2;
        const top = (mask.top + mask.curve * edge) * scaleY;
        const bottom = (mask.bottom - mask.curve * edge) * scaleY;
        for (let y = 0; y < height; y++) {
            const seamDistance = Math.max(top - y, y - bottom);
            if (seamDistance <= 0) continue;
            const offset = (y * width + x) * 4;
            if (pixels[offset + 3] === 0) continue;

            const luminance = (pixels[offset] * 2 + pixels[offset + 1] * 3 + pixels[offset + 2]) / 6;
            const distanceFromCase = seamDistance / scaleY;
            const contactShadow = 1 - 0.22 * Math.exp(-distanceFromCase / 8);
            const lighting = 0.48 + 0.64 * Math.sqrt(luminance / 255);
            const texture = finish.texture?.(sourceX, y / scaleY, sideDistance) ?? 0;
            const blend = Math.min(1, distanceFromCase / 2, sideDistance);
            for (let channel = 0; channel < 3; channel++) {
                const colour = (finish.colour[channel] * lighting + texture) * contactShadow;
                pixels[offset + channel] += (colour - pixels[offset + channel]) * blend;
            }
        }
    }
}
