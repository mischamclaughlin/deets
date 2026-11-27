import type { Device } from "../../shared/scene.ts";

type StrapFinish = {
    label: string;
    colour: readonly [number, number, number];
    texture?: "woven" | "grain";
};

export const strapFinishes = {
    black: { label: "Black silicone", colour: [38, 38, 41] },
    stone: { label: "Stone silicone", colour: [193, 185, 171] },
    olive: { label: "Olive nylon", colour: [94, 102, 67], texture: "woven" },
    brown: { label: "Brown leather", colour: [134, 83, 55], texture: "grain" },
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

/** Refinish the visible strap while retaining its source silhouette and lighting. */
export function applyPreviewStrap(pixels: Uint8ClampedArray, width: number, height: number, device: Device, strap: PreviewStrap): void {
    if (strap === "original") return;
    const finish: StrapFinish = strapFinishes[strap];
    const mask = strapMasks[device];
    const scaleX = width / mask.size[0];
    const scaleY = height / mask.size[1];
    const [left, right] = mask.sides;

    for (let x = Math.ceil(left * scaleX); x < right * scaleX; x++) {
        const edge = (2 * (x / scaleX - left) / (right - left) - 1) ** 2;
        const top = (mask.top + mask.curve * edge) * scaleY;
        const bottom = (mask.bottom - mask.curve * edge) * scaleY;
        for (let y = 0; y < height; y++) {
            const seamDistance = Math.max(top - y, y - bottom);
            if (seamDistance <= 0) continue;
            const offset = (y * width + x) * 4;
            if (pixels[offset + 3] === 0) continue;

            const luminance = (pixels[offset] * 2 + pixels[offset + 1] * 3 + pixels[offset + 2]) / 6;
            const lighting = 0.63 + luminance / 360;
            const texture = finish.texture === "woven"
                ? 7 * Math.sin(x * Math.PI / 4) * Math.sin(y * Math.PI / 4)
                : finish.texture === "grain" ? ((Math.imul(x, 17) ^ Math.imul(y, 31)) & 7) - 3 : 0;
            const blend = Math.min(1, seamDistance / 2, x - left * scaleX, right * scaleX - x);
            for (let channel = 0; channel < 3; channel++) {
                const colour = finish.colour[channel] * lighting + texture;
                pixels[offset + channel] += (colour - pixels[offset + channel]) * blend;
            }
        }
    }
}
