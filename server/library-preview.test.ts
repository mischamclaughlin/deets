/// <reference lib="dom" />
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { libraryPreviewMapping, observeLibraryPreview } from "../src/watch/library-preview.ts";
import type { LibrarySource } from "../src/watch/library-catalogue.ts";
import { scene } from "../src/watch/scene.ts";

test("visible Library cards share two native slots across searches, collapse and reopen", async (context) => {
    const visibility = new Map<Element, (visible: boolean) => void>();
    class Observer {
        callback: IntersectionObserverCallback;
        target?: Element;
        constructor(callback: IntersectionObserverCallback) { this.callback = callback; }
        observe(target: Element) {
            this.target = target;
            visibility.set(target, (visible) => this.callback(
                [{ isIntersecting: visible } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
        }
        disconnect() { if (this.target) visibility.delete(this.target); }
    }
    const previous = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");
    Object.defineProperty(globalThis, "IntersectionObserver", { value: Observer, configurable: true });
    context.after(() => {
        if (previous) Object.defineProperty(globalThis, "IntersectionObserver", previous);
        else Reflect.deleteProperty(globalThis, "IntersectionObserver");
    });
    const requests: string[] = [];
    const finish = new Map<string, () => void>();
    let peak = 0;
    context.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
        assert.equal(url, "/api/garmin/add");
        const { source } = JSON.parse(String(init.body));
        requests.push(source);
        await new Promise<void>((resolve) => {
            finish.set(source, resolve);
            peak = Math.max(peak, finish.size);
        });
        finish.delete(source);
        return Response.json({ scene, mapping: source, ops: [], areas: [], assets: {} });
    });
    const painted: string[] = [];
    function card(source: LibrarySource, expanded = true) {
        const details = Object.assign(new EventTarget(), { open: expanded });
        const target = { closest: (selector: string) => selector === "details" ? details : null } as unknown as Element;
        const close = observeLibraryPreview(target, async (signal) => {
            await libraryPreviewMapping(JSON.stringify(scene), source, "null");
            if (!signal.aborted) painted.push(source);
        });
        context.after(close);
        return { visible: (value = true) => visibility.get(target)?.(value), close,
            expand: (open: boolean) => { details.open = open; details.dispatchEvent(new Event("toggle")); } };
    }
    const collapsed = card("date", false);
    collapsed.visible();
    const offscreen = card("minutes");
    offscreen.visible(false);
    assert.deepEqual(requests, []);

    const first = card("seconds"), second = card("hours");
    first.visible();
    second.visible();
    const removedBySearch = card("time");
    removedBySearch.visible();
    removedBySearch.close();
    const scrolledAway = card("alarms");
    scrolledAway.visible();
    scrolledAway.visible(false);
    collapsed.expand(true);
    collapsed.visible();
    collapsed.expand(false);
    assert.deepEqual(requests, ["seconds", "hours"]);

    first.close();
    second.close();
    const reopened = card("seconds");
    reopened.visible();
    assert.equal(requests.length, 2, "closing the picker cannot free a still-running native slot");
    finish.get("seconds")!();
    finish.get("hours")!();
    await setImmediate();
    assert.deepEqual(requests, ["seconds", "hours"], "the reopened card reused the completed native mapping");
    assert.deepEqual(painted, ["seconds"], "old results cannot paint into the new search or a closed picker");

    collapsed.expand(true);
    collapsed.visible();
    assert.deepEqual(requests, ["seconds", "hours", "date"]);
    finish.get("date")!();
    await setImmediate();
    assert.equal(peak, 2);
    assert.deepEqual(painted, ["seconds", "date"]);
});

test("matching cards share a pending native mapping and failed requests can be retried", async (context) => {
    let fail = true;
    const fetch = context.mock.method(globalThis, "fetch", async () => {
        if (fail) throw new Error("Bridge unavailable");
        return Response.json({ scene, mapping: "retry", ops: [], areas: [], assets: {} });
    });
    const snapshot = JSON.stringify(scene);
    const first = libraryPreviewMapping(snapshot, "steps", "null");
    const reopened = libraryPreviewMapping(snapshot, "steps", "null");
    assert.equal(reopened, first);
    await assert.rejects(reopened, /Bridge unavailable/);
    fail = false;
    assert.equal((await libraryPreviewMapping(snapshot, "steps", "null")).mapping, "retry");
    assert.equal(fetch.mock.callCount(), 2);
});
