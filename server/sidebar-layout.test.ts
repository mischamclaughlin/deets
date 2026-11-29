import assert from "node:assert/strict";
import test from "node:test";
import { defaultSidebarLayout, moveSidebarPane, parseSidebarLayout } from "../src/watch/sidebar-layout.ts";

test("sidebar panes reorder within a sidebar and can move into an empty sidebar", () => {
    const reordered = moveSidebarPane(defaultSidebarLayout, "inspector", { side: "right", index: 0 });
    assert.deepEqual(reordered, { left: ["document"], right: ["inspector", "layers"] });
    const grouped = moveSidebarPane(reordered, "document", { side: "right", index: 1 });
    assert.deepEqual(grouped, { left: [], right: ["inspector", "document", "layers"] });
    assert.deepEqual(moveSidebarPane(grouped, "layers", { side: "left", index: 0 }), {
        left: ["layers"], right: ["inspector", "document"],
    });
    assert.strictEqual(moveSidebarPane(grouped, "document", { side: "right", index: 1 }), grouped);
    assert.deepEqual(defaultSidebarLayout, { left: ["document"], right: ["layers", "inspector"] });
});

test("saved sidebar layouts require all panes exactly once and allow either sidebar to be empty", () => {
    const valid = { left: [], right: ["layers", "document", "inspector"] };
    assert.deepEqual(parseSidebarLayout(valid), valid);
    for (const invalid of [
        null,
        { left: ["document"], right: ["layers"] },
        { left: ["document", "layers"], right: ["layers"] },
        { left: ["unknown"], right: ["layers", "inspector"] },
    ]) assert.strictEqual(parseSidebarLayout(invalid), defaultSidebarLayout);
});
