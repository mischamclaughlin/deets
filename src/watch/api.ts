import { isInstalledFaceList, type NearbyWatch, type RememberedWatch, type WirelessEvent } from "../../shared/wireless-sync.ts";
import type { PreviewScenario } from "./preview-scenario.ts";
import type { ActivityAddOptions, ClockSource, DateSource, ColourChannel, ColourPreset, ColourPresetChannel, CustomIcon, DividerSymbol, Device, Scene, TextDefaults, TextPreset, Typography, WatchMapping, WatchColourPreview, WatchSwapPreview } from "../../shared/scene.ts";
import type { EditorLayout } from "./editor-layout.ts";
import type { DesignDocument } from "./design-file.ts";
import type { GridSettings } from "./grid.ts";
import type { LibrarySource } from "./library-catalogue.ts";
import { preparedMapping, rememberMapping } from "./mapping-cache.ts";

export class UploadedFontUnavailable extends Error {
    readonly family: string;
    constructor(message: string, family: string) {
        super(message);
        this.family = family;
    }
}

async function post<T>(
    path: string,
    payload: unknown,
    signal?: AbortSignal,
): Promise<T> {
    const response = await fetch(`/api/garmin/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal,
    });
    if (!response.ok) {
        const error = (await response.json()) as { error?: string; missingFont?: string };
        const message = error.error ?? "The Garmin operation could not complete.";
        if (typeof error.missingFont === "string" && /^upload:[a-f0-9]{64}$/.test(error.missingFont))
            throw new UploadedFontUnavailable(message, error.missingFont);
        throw new Error(message);
    }
    const result = await response.json();
    if (!(payload && typeof payload === "object" && ("preview" in payload || "swapPreview" in payload || "colourPreview" in payload)) && result && typeof result === "object" && "mapping" in result && "scene" in result &&
        "ops" in result && Array.isArray(result.ops) && "areas" in result && Array.isArray(result.areas) &&
        "assets" in result && result.assets)
        rememberMapping(result as WatchMapping, (payload as { night?: boolean }).night ?? false);
    return result as T;
}

export const mapWatch = (scene: Scene, night = false, signal?: AbortSignal) =>
    post<WatchMapping>("layout", { scene, night }, signal);

/** Editing can reuse prepared native pixels; export always requests a fresh proof. */
export const previewWatch = (scene: Scene, night = false, signal?: AbortSignal, preview?: PreviewScenario, swapPreview?: WatchSwapPreview, colourPreview?: WatchColourPreview) => {
    if (preview || swapPreview || colourPreview) return post<WatchMapping>("layout", { scene, night, preview, swapPreview, colourPreview }, signal);
    const prepared = preparedMapping(scene, night);
    return prepared ? Promise.resolve(prepared) : mapWatch(scene, night, signal);
};

/** Export the exact scene snapshot that supplied the validated mapping token. */
export async function exportGarmin(
    scene: Scene,
    signal?: AbortSignal,
    grid?: GridSettings,
    layout?: EditorLayout,
): Promise<Blob> {
    const snapshot = structuredClone(scene);
    const gridSnapshot = grid === undefined ? undefined : structuredClone(grid);
    const layoutSnapshot = layout === undefined ? undefined : structuredClone(layout);
    const mapped = await mapWatch(snapshot, false, signal);
    const response = await fetch("/api/garmin/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scene: mapped.scene, mapping: mapped.mapping, ...(gridSnapshot === undefined ? {} : { grid: gridSnapshot }), ...(layoutSnapshot === undefined ? {} : { layout: layoutSnapshot }) }),
        signal,
    });
    if (!response.ok) {
        const error = (await response.json()) as { error?: string };
        throw new Error(error.error ?? "The Garmin export could not complete.");
    }
    return response.blob();
}


export const discoverWatches = (signal?: AbortSignal) =>
    post<NearbyWatch[]>("wireless/scan", {}, signal);

async function wirelessFaces(action: 'faces' | 'remove', payload: { watch: RememberedWatch; faceID?: string }, signal?: AbortSignal) {
    const faces = await post<unknown>(`wireless/${action}`, payload, signal);
    signal?.throwIfAborted();
    if (!isInstalledFaceList(faces))
        throw new Error("The watch returned an invalid face list. Scan again.");
    return faces;
}

export const listWirelessFaces = (watch: RememberedWatch, signal?: AbortSignal) =>
    wirelessFaces('faces', { watch }, signal);

export const removeWirelessFace = (watch: RememberedWatch, faceID: string, signal?: AbortSignal) =>
    wirelessFaces('remove', { watch, faceID }, signal);

/** Map the clicked snapshot through the same native boundary as Garmin export. */
export async function sendWirelessDesign(
    design: DesignDocument,
    watch: NearbyWatch,
    pair: boolean,
    report: (event: WirelessEvent) => void,
    signal?: AbortSignal,
): Promise<void> {
    signal?.throwIfAborted();
    const { scene, grid, layout } = structuredClone(design);
    const mapped = await mapWatch(scene, false, signal);
    signal?.throwIfAborted();
    const response = await fetch("/api/garmin/wireless/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scene: mapped.scene, mapping: mapped.mapping, grid, layout, watch, pair }),
        signal,
    });
    if (!response.ok) {
        const error = await response.json() as { error?: string };
        throw new Error(error.error ?? "The Bluetooth send could not start.");
    }
    if (!response.body) throw new Error("The Bluetooth sender returned no result.");
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    const stopReading = () => { void reader.cancel().catch(() => undefined); };
    signal?.addEventListener("abort", stopReading, { once: true });
    let pending = "";
    let finished = false;
    try {
        signal?.throwIfAborted();
        while (true) {
            const { value, done } = await reader.read();
            signal?.throwIfAborted();
            if (done) break;
            pending += value;
            let end = pending.indexOf("\n");
            while (end !== -1) {
                signal?.throwIfAborted();
                const event = JSON.parse(pending.slice(0, end)) as WirelessEvent;
                pending = pending.slice(end + 1);
                if (event.phase === "error") throw new Error(event.message);
                report(event);
                if (event.phase === "complete") finished = true;
                end = pending.indexOf("\n");
            }
        }
    } finally {
        signal?.removeEventListener("abort", stopReading);
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
    }
    if (!finished) throw new Error("The Bluetooth connection closed before reporting a transfer result. Retry.");
}

export const setTypography = (scene: Scene, elementId: string, typography: Typography, signal?: AbortSignal) =>
    post<WatchMapping>("typography", { scene, elementId, typography }, signal);

export const setSelectionTypography = (scene: Scene, elementIds: readonly string[], typography: Partial<Typography>, signal?: AbortSignal) =>
    post<WatchMapping>("typography", { scene, elementIds, typography }, signal);

export async function uploadFont(file: File, signal?: AbortSignal): Promise<{ id: string; name: string }> {
    if (!/\.(ttf|otf)$/i.test(file.name) || file.size > 5 * 1024 * 1024)
        throw new Error("Choose a TTF or OTF font up to 5 MB.");
    const response = await fetch("/api/garmin/font", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "X-Font-Name": encodeURIComponent(file.name) },
        body: file,
        signal,
    });
    if (!response.ok) {
        const result = await response.json() as { error?: string };
        throw new Error(result.error ?? "The font could not be uploaded.");
    }
    return response.json() as Promise<{ id: string; name: string }>;
}


export const setClockSource = (scene: Scene, elementId: string, source: ClockSource, signal?: AbortSignal) =>
    post<WatchMapping>("clock", { scene, elementId, source }, signal);


export const addTime = (scene: Scene, signal?: AbortSignal) =>
    post<WatchMapping>("add", { scene, source: "time" }, signal);

export const setWatchFont = (scene: Scene, family: string, signal?: AbortSignal) =>
    post<WatchMapping>("watch-font", { scene, family }, signal);

export const setFontInheritance = (scene: Scene, elementId: string, inherit: boolean, signal?: AbortSignal) =>
    post<WatchMapping>("inherit-font", { scene, elementId, inherit }, signal);

export const addDivider = (scene: Scene, signal?: AbortSignal) =>
    post<WatchMapping>("add", { scene, source: "divider" }, signal);

export const setDividerSymbol = (scene: Scene, elementId: string, symbol: DividerSymbol, signal?: AbortSignal) =>
    post<WatchMapping>("divider", { scene, elementId, symbol }, signal);

export const setSecondsSize = (scene: Scene, elementId: string, size: "full" | "half", signal?: AbortSignal) =>
    post<WatchMapping>("seconds-size", { scene, elementId, size }, signal);

export const copyElement = (scene: Scene, elementId: string, signal?: AbortSignal) =>
    post<WatchMapping>("copy-element", { scene, elementId }, signal);

export const deleteElement = (scene: Scene, elementId: string, signal?: AbortSignal) =>
    post<WatchMapping>("delete-element", { scene, elementId }, signal);

export const setTextDefaults = (scene: Scene, defaults: TextDefaults, signal?: AbortSignal) =>
    post<WatchMapping>("text-defaults", { scene, defaults }, signal);

export const applyTextDefaults = (scene: Scene, elementId: string, signal?: AbortSignal) =>
    post<WatchMapping>("apply-text-defaults", { scene, elementId }, signal);

export const setTextPresets = (scene: Scene, presets: TextPreset[], defaultPresetId: string | null, signal?: AbortSignal) =>
    post<WatchMapping>("text-presets", { scene, presets, defaultPresetId }, signal);

export const applyTextPreset = (scene: Scene, elementId: string, presetId: string | null, signal?: AbortSignal) =>
    post<WatchMapping>("apply-text-preset", { scene, elementId, presetId }, signal);

export const setColourPresets = (scene: Scene, presets: ColourPreset[], signal?: AbortSignal) =>
    post<WatchMapping>("colour-presets", { scene, presets }, signal);

export const setElementColour = (scene: Scene, elementId: string, channel: ColourChannel, colour: number, signal?: AbortSignal) =>
    post<WatchMapping>("element-colour", { scene, elementId, channel, colour }, signal);

export const setElementColourPreset = (scene: Scene, elementId: string, channel: ColourPresetChannel, presetId: string | null, signal?: AbortSignal) =>
    post<WatchMapping>("element-colour-preset", { scene, elementId, channel, presetId }, signal);

export const setElementsColourPreset = (scene: Scene, elementIds: readonly string[], channel: ColourPresetChannel, presetId: string | null, signal?: AbortSignal) =>
    post<WatchMapping>("element-colour-preset", { scene, elementIds, channel, presetId }, signal);

export const addDate = (scene: Scene, signal?: AbortSignal) =>
    post<WatchMapping>("add", { scene, source: "numericDate" }, signal);

export const setDateSource = (scene: Scene, elementId: string, source: DateSource, signal?: AbortSignal) =>
    post<WatchMapping>("date", { scene, elementId, source }, signal);

/** Rebuild editable text from source fonts before editing or exporting it. */
export const refreshFonts = (scene: Scene, signal?: AbortSignal) =>
    post<WatchMapping>("refresh-fonts", { scene }, signal);

export const convertWatchDevice = (scene: Scene, device: Device, signal?: AbortSignal) =>
    post<WatchMapping>("device", { scene, device }, signal);

export const fitElementBox = (scene: Scene, elementId: string, signal?: AbortSignal) =>
    post<WatchMapping>("fit-box", { scene, elementId }, signal);

export const addElement = (scene: Scene, source: LibrarySource, signal?: AbortSignal, options?: ActivityAddOptions) =>
    post<WatchMapping>("add", { scene, source, ...(options ? { options } : {}) }, signal);

export const addSwapElement = (scene: Scene, anchorId: string, source: LibrarySource | "areaFill", signal?: AbortSignal) =>
    post<WatchMapping>("add-swap", { scene, anchorId, source }, signal);

export const addSwapIcon = (scene: Scene, anchorId: string, icon: CustomIcon, signal?: AbortSignal) =>
    post<WatchMapping>("add-swap", { scene, anchorId, icon }, signal);

export const setActivityGraph = (scene: Scene, elementId: string, enabled: boolean, signal?: AbortSignal) =>
    post<WatchMapping>("activity-graph", { scene, elementId, enabled }, signal);

/** Edit literal text through native validation and native box fitting. */
export const setLabelText = (scene: Scene, elementId: string, text: string, signal?: AbortSignal) =>
    post<WatchMapping>("label-text", { scene, elementId, text }, signal);
