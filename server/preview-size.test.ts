import assert from "node:assert/strict";
import test from "node:test";
import { realDisplayDiameter } from "../src/watch/preview-size.ts";

test("real-size preview uses Garmin display dimensions", () => {
    assert.equal(realDisplayDiameter("epix2pro42mm"), 30.4);
    assert.equal(realDisplayDiameter("epix2pro47mm"), 33.02);
    assert.equal(realDisplayDiameter("epix2pro51mm"), 35.56);
    assert.equal(realDisplayDiameter("fr165m"), 30.4);
});

test("real-size calibration compensates for the measured ruler width", () => {
    assert.equal(realDisplayDiameter("fr165m", 25), 60.8);
    assert.equal(realDisplayDiameter("fr165m", 100), 15.2);
});
