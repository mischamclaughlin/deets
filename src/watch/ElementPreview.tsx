import { useEffect, useRef, useState } from "react";
import type { ActivityAddOptions, Scene } from "../../shared/scene.ts";
import { libraryPreviewMapping, observeLibraryPreview } from "./library-preview.ts";
import type { LibrarySource } from "./library-catalogue.ts";
import { paintWatch } from "./raster.ts";

/** Render the actual native element, including its current default font. */
export function ElementPreview({ scene, source, options }: { scene: Scene; source: LibrarySource; options?: ActivityAddOptions }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const surface = useRef<HTMLSpanElement>(null);
    const [result, setResult] = useState<{ key: string; status: "ready" | "error" }>();
    const selection = JSON.stringify(options ?? null);
    const snapshot = JSON.stringify({ ...scene, background: 0, nightBackground: undefined, elements: [] });
    const key = JSON.stringify([source, selection, snapshot]);
    const status = result?.key === key ? result.status : "loading";
    useEffect(() => observeLibraryPreview(surface.current!, async (signal) => {
        try {
            const mapping = await libraryPreviewMapping(snapshot, source, selection);
            if (signal.aborted) return;
            const frame = document.createElement("canvas");
            await paintWatch(frame, { ...mapping, background: 0x1c2927 }, signal);
            if (signal.aborted || !canvas.current) return;
            const elements = mapping.scene.elements;
            const left = Math.min(...elements.map((element) => element.x));
            const top = Math.min(...elements.map((element) => element.y));
            const width = Math.max(...elements.map((element) => element.x + element.width)) - left;
            const height = Math.max(...elements.map((element) => element.y + element.height)) - top;
            const output = canvas.current;
            output.width = width;
            output.height = height;
            const context = output.getContext("2d")!;
            context.imageSmoothingEnabled = false;
            context.drawImage(frame, left, top, width, height, 0, 0, width, height);
            setResult({ key, status: "ready" });
        } catch {
            if (!signal.aborted) setResult({ key, status: "error" });
        }
    }), [key, snapshot, source, selection]);
    return <span ref={surface} className="element-preview" aria-hidden="true">
        <canvas ref={canvas} className={status === "ready" ? "" : "preview-hidden"} />
        {status !== "ready" && <span className="preview-placeholder">{status === "error" ? "Preview unavailable" : "Loading preview…"}</span>}
    </span>;
}
