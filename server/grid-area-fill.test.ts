import assert from "node:assert/strict";
import { test } from "node:test";
import type { Scene, WatchMapping } from "../shared/scene.ts";
import { addGridLine, defaultGrid } from "../src/watch/grid.ts";
import { selectGridArea } from "../src/watch/grid-area.ts";
import { fillGridArea } from "../src/watch/grid-area-fill.ts";
import { callBridge } from "./bridge.ts";

const size = 390;
const inset = 16;
const scene: Scene = { version: 2, name: "Grid fill", device: "fr165m", background: 0, edgeInset: inset, elements: [] };
const { grid } = addGridLine({ ...defaultGrid, visible: true }, "rows");
const area = selectGridArea(size, inset, grid, { x: 195, y: 76 });
assert.ok(area);

test("native area fills preserve the selected pixels up to the curved content edge", async () => {
    const candidate = fillGridArea(scene, area.box, [area], 0xfefefe, true, "fill-edge");
    const mapping = await callBridge<WatchMapping>("layout", { scene: candidate, night: true });
    assert.deepEqual(mapping.scene, candidate);
    const pixels = new Set<number>();
    for (const operation of mapping.ops) {
        assert.equal(operation.kind, "rect");
        assert.equal(operation.elementId, "fill-edge");
        for (let y = operation.y; y < operation.y + operation.height; y++) {
            for (let x = operation.x; x < operation.x + operation.width; x++) {
                assert.ok(Math.hypot(x + .5 - size / 2, y + .5 - size / 2) <= size / 2 - inset);
                pixels.add(y * size + x);
            }
        }
    }
    assert.equal(pixels.size, area.pixels);
    assert.ok(pixels.size > area.box.width * area.box.height);
    const switched = await callBridge<WatchMapping>("device", { scene: candidate, device: "epix2pro51mm" });
    assert.deepEqual(switched.scene.elements[0].areaFill, candidate.elements[0].areaFill);
});

test("placement-box fills use one rectangle and sit below existing art", async () => {
    const existing = fillGridArea(scene, area.box, [area], 0xffffff, false, "existing-fill");
    const candidate = fillGridArea(existing, area.box, [area], 0x123456, false, "fill-box");
    const { ops } = await callBridge<WatchMapping>("layout", { scene: candidate });
    assert.equal(ops.length, 2);
    assert.deepEqual(ops.map((operation) => operation.elementId), ["fill-box", "existing-fill"]);
    assert.deepEqual(ops.map(({ x, y, width, height }) => ({ x, y, width, height })), [area.box, area.box]);
});

test("native validation rejects a fill run outside its recorded coverage box", async () => {
    const candidate = fillGridArea(scene, area.box, [area], 0xffffff, true, "fill-edge");
    const mask = candidate.elements[0].areaFill!;
    mask.rectangles.push([0, 0, mask.width + 1, 1]);
    await assert.rejects(callBridge("layout", { scene: candidate }), /native-pixel coverage/);
});
