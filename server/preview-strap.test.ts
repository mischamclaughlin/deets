import assert from "node:assert/strict";
import test from "node:test";
import { applyPreviewStrap, isPreviewStrap, strapFinishes } from "../src/watch/preview-strap.ts";
import type { Device } from "../shared/scene.ts";

const models: [Device, number, number][] = [
    ["epix2pro42mm", 618, 849],
    ["epix2pro47mm", 646, 887],
    ["epix2pro51mm", 730, 1003],
    ["fr165m", 565, 842],
];

test("preview strap finishes recolour both ends while preserving the case and alpha on every watch", () => {
    for (const [device, width, height] of models) {
        const original = new Uint8ClampedArray(width * height * 4).fill(110);
        const centre = Math.floor(width / 2);
        const at = (x: number, y: number) => (y * width + x) * 4;
        const transparent = at(centre, 25);
        original[transparent + 3] = 0;

        const expected = original.slice();
        applyPreviewStrap(original, width, height, device, "original");
        assert.deepEqual(original, expected, device);

        const topColours = new Set<string>();
        for (const id of Object.keys(strapFinishes)) {
            assert.ok(isPreviewStrap(id));
            const variant = original.slice();
            applyPreviewStrap(variant, width, height, device, id);

            const pixel = (index: number) => variant.slice(index, index + 4);
            const top = pixel(at(centre, 40));
            assert.notEqual(top[0], 110, device);
            assert.notEqual(pixel(at(centre, height - 40))[0], 110, device);
            assert.deepEqual([...pixel(transparent)], [110, 110, 110, 0], device);
            assert.equal(top[3], 110, device);
            assert.deepEqual([...pixel(at(centre, Math.floor(height / 2)))], [110, 110, 110, 110], device);
            assert.deepEqual([...pixel(at(10, 40))], [110, 110, 110, 110], device);
            topColours.add(top.toString());
        }
        assert.equal(topColours.size, Object.keys(strapFinishes).length, device);
    }
});

test("the 42 mm strap finishes keep the metal adapters intact", () => {
    const [device, width, height] = models[0];
    const pixels = new Uint8ClampedArray(width * height * 4).fill(110);
    applyPreviewStrap(pixels, width, height, device, "olive");
    const centre = Math.floor(width / 2);
    for (const y of [105, 720]) {
        const offset = (y * width + centre) * 4;
        assert.deepEqual([...pixels.slice(offset, offset + 4)], [110, 110, 110, 110]);
    }
});

test("leather stitches sit inside both strap edges with gaps between them", () => {
    const [device, width, height] = models[1];
    const pixels = new Uint8ClampedArray(width * height * 4).fill(110);
    applyPreviewStrap(pixels, width, height, device, "brown");
    const red = (x: number, y: number) => pixels[(y * width + x) * 4];

    for (const x of [205, 452]) {
        assert.ok(red(x, 45) > red(x, 54) + 25, "thread contrasts with its gap");
        assert.ok(red(x, 45) > red(323, 45) + 25, "thread stays near the edge");
    }
});
