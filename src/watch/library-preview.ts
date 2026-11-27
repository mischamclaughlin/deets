import type { ActivityAddOptions, Scene, WatchMapping } from "../../shared/scene.ts";
import { addElement } from "./api.ts";
import type { LibrarySource } from "./library-catalogue.ts";

const mappings = new Map<string, Promise<WatchMapping>>();
const pending = new Set<() => void>();
const concurrency = 2;
let active = 0;

function drain() {
    while (active < concurrency && pending.size) {
        const next = pending.values().next().value!;
        pending.delete(next);
        next();
    }
}

/** Observe the preview surface inside the scrolling results, including native details clipping. */
export function observeLibraryPreview(target: Element, render: (signal: AbortSignal) => Promise<void>) {
    const controller = new AbortController();
    const section = target.closest("details");
    let started = false;
    function stopObserving() {
        observer.disconnect();
        section?.removeEventListener("toggle", watchSection);
        pending.delete(start);
    }
    function watchSection() {
        if (section?.open === false) {
            observer.disconnect();
            pending.delete(start);
        } else {
            observer.observe(target);
        }
    }
    function start() {
        if (controller.signal.aborted || section?.open === false) return;
        started = true;
        stopObserving();
        active++;
        void render(controller.signal).finally(() => {
            active--;
            drain();
        });
    }
    const observer = new IntersectionObserver((entries) => {
        if (started || controller.signal.aborted) return;
        if (entries.at(-1)?.isIntersecting && section?.open !== false) {
            pending.add(start);
            drain();
        } else {
            pending.delete(start);
        }
    }, { root: target.closest(".picker-results") });
    section?.addEventListener("toggle", watchSection);
    watchSection();
    return () => {
        controller.abort();
        stopObserving();
    };
}

export function libraryPreviewMapping(snapshot: string, source: LibrarySource, selection: string) {
    const key = JSON.stringify([source, selection, snapshot]);
    const cached = mappings.get(key);
    if (cached) return cached;
    // The bridge completes native work even if the picker closes. Keep its slot
    // until the reply arrives and reuse the mapping if this card appears again.
    const mapping = addElement(JSON.parse(snapshot) as Scene, source, undefined,
        (JSON.parse(selection) as ActivityAddOptions | null) ?? undefined).catch((error: unknown) => {
            if (mappings.get(key) === mapping) mappings.delete(key);
            throw error;
        });
    mappings.set(key, mapping);
    if (mappings.size > 48) mappings.delete(mappings.keys().next().value!);
    return mapping;
}
