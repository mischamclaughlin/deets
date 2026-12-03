import { parsePreviewScenario } from "../src/watch/preview-scenario.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, lstat, rename, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import type { Plugin, ViteDevServer } from "vite";
import { defaultGrid } from "../src/watch/grid.ts";
import { parseDesign } from "../src/watch/design-file.ts";
import type { WatchMapping } from "../shared/scene.ts";
import { BridgeBusyError, callBridge, GarminError, UploadedFontUnavailable } from "./bridge.ts";
import { devicePreview } from "./device-preview.ts";
import { createWirelessSender, wirelessActions } from "./garmin-wireless.ts";
import type { WirelessTransport } from "./garmin-wireless.ts";

const MAX_BODY = 65_536;
const MAX_FONT = 5 * 1024 * 1024;

class RequestError extends GarminError {
    status: number;
    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

/** Uploaded font names are metadata only; content hashes own every cache path. */
async function uploadFont(request: IncomingMessage) {
    if (request.headers["content-type"] !== "application/octet-stream")
        throw new RequestError(415, "Upload a TTF or OTF font as application/octet-stream.");
    const header = request.headers["x-font-name"];
    let name: string;
    try {
        if (typeof header !== "string" || header.length > 1024) throw new Error();
        name = decodeURIComponent(header);
        if (!name || name.length > 255 || name !== basename(name) || name.includes("\\") ||
            Array.from(name).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127))
            throw new Error();
    } catch {
        throw new RequestError(400, "Provide a valid font filename.");
    }
    if (![".ttf", ".otf"].includes(extname(name).toLowerCase()))
        throw new RequestError(415, "Choose a TTF or OTF font.");
    const length = request.headers["content-length"];
    if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > MAX_FONT))
        throw new RequestError(413, "Fonts must be no larger than 5 MB.");
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request) {
        const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytes += part.length;
        if (bytes > MAX_FONT) throw new RequestError(413, "Fonts must be no larger than 5 MB.");
        chunks.push(part);
    }
    const font = Buffer.concat(chunks, bytes);
    if (font.length < 12 || !["00010000", "4f54544f"].includes(font.subarray(0, 4).toString("hex")))
        throw new RequestError(400, "This file is not a supported TTF or OTF font.");
    const digest = createHash("sha256").update(font).digest("hex");
    const directory = join(tmpdir(), "deets-fonts-v1");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink())
        throw new RequestError(400, "The local font cache is unavailable.");
    const temporary = join(directory, `.${digest}.${randomUUID()}.tmp`);
    try {
        await writeFile(temporary, font, { flag: "wx", mode: 0o600 });
        await rename(temporary, join(directory, `${digest}.font`));
    } finally {
        await unlink(temporary).catch(() => undefined);
    }
    return { id: `upload:${digest}`, name };
}
const sendError = (
    response: ServerResponse,
    status: number,
    message: string,
    missingFont?: string,
) => {
    response.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
    });
    response.end(JSON.stringify({ error: message, missingFont }));
};

function sendApplication(response: ServerResponse, encoded: string, filename: string) {
    const application = Buffer.from(encoded, "base64");
    response.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": application.length,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
    });
    response.end(application);
}

async function body(
    request: IncomingMessage,
): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request) {
        const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytes += part.length;
        if (bytes > MAX_BODY) throw new GarminError("The scene exceeds the request limit.");
        chunks.push(part);
    }
    try {
        const value: unknown = JSON.parse(Buffer.concat(chunks, bytes).toString("utf8"));
        if (!value || typeof value !== "object" || Array.isArray(value))
            throw new Error();
        return value as Record<string, unknown>;
    } catch {
        throw new GarminError("A JSON scene object is required.");
    }
}

function validateEditableMetadata(payload: Record<string, unknown>) {
    if (!("grid" in payload || "layout" in payload)) return;
    try {
        const { scene, layout } = payload;
        const grid = "grid" in payload ? payload.grid : defaultGrid;
        parseDesign(JSON.stringify({ format: "deets", version: 1, scene, grid, layout }));
    } catch {
        throw new RequestError(400, "Choose valid editable design, grid and layer settings.");
    }
}

/** Same-origin local API with temporary local font assets, shared by Vite dev and preview. */
export function garmin(wirelessTransport?: WirelessTransport): Plugin {
    let compiling = false;
    let pendingHealth: Promise<unknown> | undefined;
    async function compile<T>(operation: () => Promise<T>): Promise<T> {
        if (compiling) throw new RequestError(409, "A Garmin export is already running.");
        compiling = true;
        try { return await operation(); }
        finally { compiling = false; }
    }
    const watchSender = createWirelessSender(compile, wirelessTransport);
    const install = (
        server: Pick<ViteDevServer, "middlewares" | "httpServer" | "config">,
    ) => {
        server.middlewares.use((request, response, next) => {
            if (!request.url?.startsWith("/api/garmin/")) return next();
            const handle = async () => {
                const address = server.httpServer?.address();
                const port =
                    address && typeof address !== "string"
                        ? address.port
                        : server.config.server.port;
                const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
                if (
                    !request.headers.host ||
                    !hosts.includes(request.headers.host)
                )
                    return sendError(
                        response,
                        403,
                        "Use this app from its local server address.",
                    );
                if (
                    request.method === "POST" &&
                    !hosts.some(
                        (host) => request.headers.origin === `http://${host}`,
                    )
                )
                    return sendError(
                        response,
                        403,
                        "A same-origin request is required.",
                    );
                if (request.method === "GET" && request.url?.startsWith("/api/garmin/device-preview/")) {
                    const preview = await devicePreview(request.url.slice("/api/garmin/device-preview/".length));
                    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
                    response.end(JSON.stringify(preview));
                    return;
                }
                if (
                    request.method === "GET" &&
                    request.url === "/api/garmin/health"
                ) {
                    pendingHealth ??= callBridge("health", {}).finally(() => { pendingHealth = undefined; });
                    const health = await pendingHealth;
                    if (response.destroyed) return;
                    response.writeHead(200, {
                        "Content-Type": "application/json",
                        "Cache-Control": "no-store",
                    });
                    response.end(JSON.stringify(health));
                    return;
                }
                const wireless = wirelessActions.find((action) => request.url === `/api/garmin/wireless/${action}`);
                if (
                    !wireless && !["/api/garmin/device", "/api/garmin/activity-graph", "/api/garmin/layout", "/api/garmin/export", "/api/garmin/typography", "/api/garmin/refresh-fonts", "/api/garmin/font", "/api/garmin/clock", "/api/garmin/date", "/api/garmin/add", "/api/garmin/add-swap", "/api/garmin/watch-font", "/api/garmin/inherit-font", "/api/garmin/divider", "/api/garmin/label-text", "/api/garmin/seconds-size", "/api/garmin/text-defaults", "/api/garmin/apply-text-defaults", "/api/garmin/fit-box", "/api/garmin/copy-element", "/api/garmin/delete-element", "/api/garmin/text-presets", "/api/garmin/apply-text-preset", "/api/garmin/colour-presets", "/api/garmin/element-colour", "/api/garmin/element-colour-preset"].includes(
                        request.url ?? "",
                    )
                )
                    return sendError(
                        response,
                        404,
                        "Unknown Garmin operation.",
                    );
                if (request.method !== "POST")
                    return sendError(
                        response,
                        405,
                        "This operation requires POST.",
                    );
                if (request.url === "/api/garmin/font") {
                    const font = await uploadFont(request);
                    response.writeHead(200, {
                        "Content-Type": "application/json",
                        "Cache-Control": "no-store",
                    });
                    response.end(JSON.stringify(font));
                    return;
                }
                if (
                    !request.headers["content-type"]?.startsWith(
                        "application/json",
                    )
                )
                    return sendError(
                        response,
                        415,
                        "A JSON scene is required.",
                    );
                const payload = await body(request);
                if (wireless) {
                    const controller = new AbortController();
                    const disconnect = () => controller.abort();
                    response.once("close", disconnect);
                    if (response.destroyed) disconnect();
                    try {
                        if (wireless !== "send") {
                            if (wireless === "scan" && Object.keys(payload).length)
                                throw new RequestError(400, "Start the scan without a target.");
                            const result = wireless === "scan"
                                ? await watchSender.scan(controller.signal)
                                : await watchSender.installedFaces(wireless, payload, controller.signal);
                            if (!controller.signal.aborted) {
                                response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
                                response.end(JSON.stringify(result));
                            }
                        } else {
                            response.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
                            response.flushHeaders();
                            try {
                                validateEditableMetadata(payload);
                                await watchSender.send(payload, (event) => {
                                    if (!controller.signal.aborted) response.write(JSON.stringify(event) + "\n");
                                }, controller.signal);
                            } catch (error) {
                                if (!controller.signal.aborted) response.write(JSON.stringify({
                                    phase: "error",
                                    message: error instanceof GarminError ? error.message : "The Bluetooth send could not complete. Try again.",
                                }) + "\n");
                            } finally {
                                response.end();
                            }
                        }
                    } finally {
                        response.off("close", disconnect);
                    }
                    return;
                }
                const colourPresets = request.url === "/api/garmin/colour-presets";
                const elementColour = request.url === "/api/garmin/element-colour";
                const elementColourPreset = request.url === "/api/garmin/element-colour-preset";
                const exporting = request.url === "/api/garmin/export";
                const presets = request.url === "/api/garmin/text-presets";
                const applyPreset = request.url === "/api/garmin/apply-text-preset";
                const defaults = request.url === "/api/garmin/text-defaults";
                const action = request.url === "/api/garmin/fit-box" ? "fit-box"
                    : request.url === "/api/garmin/copy-element" ? "copy-element"
                    : request.url === "/api/garmin/delete-element" ? "delete-element"
                        : request.url === "/api/garmin/apply-text-defaults" ? "apply-text-defaults" : undefined;
                const refreshFonts = request.url === "/api/garmin/refresh-fonts";
                const deviceChange = request.url === "/api/garmin/device";
                const typography = request.url === "/api/garmin/typography";
                const clock = request.url === "/api/garmin/clock";
                const date = request.url === "/api/garmin/date";
                const secondsSize = request.url === "/api/garmin/seconds-size";
                const labelText = request.url === "/api/garmin/label-text";
                const divider = request.url === "/api/garmin/divider";
                const activityGraph = request.url === "/api/garmin/activity-graph";
                const adding = request.url === "/api/garmin/add";
                const addSwap = request.url === "/api/garmin/add-swap";
                const watchFont = request.url === "/api/garmin/watch-font";
                const inheritFont = request.url === "/api/garmin/inherit-font";
                const allowed = exporting
                    ? ["scene", "mapping", "grid", "layout"]
                    : colourPresets ? ["scene", "presets"]
                        : elementColour ? ["scene", "elementId", "channel", "colour"]
                        : elementColourPreset ? ["scene", "elementId", "elementIds", "channel", "presetId"]
                        : presets ? ["scene", "presets", "defaultPresetId"]
                        : applyPreset ? ["scene", "elementId", "presetId"]
                        : defaults ? ["scene", "defaults"]
                        : action ? ["scene", "elementId"]
                        : addSwap ? ["scene", "anchorId", "source", "icon"]
                        : refreshFonts ? ["scene"]
                        : deviceChange ? ["scene", "device"]
                        : typography ? ["scene", "elementId", "elementIds", "typography"]
                        : secondsSize ? ["scene", "elementId", "size"]
                        : labelText ? ["scene", "elementId", "text"]
                        : divider ? ["scene", "elementId", "symbol"]
                        : clock || date ? ["scene", "elementId", "source"]
                            : activityGraph ? ["scene", "elementId", "enabled"] : adding ? ["scene", "source", "options"]
                                : watchFont ? ["scene", "family"]
                                    : inheritFont ? ["scene", "elementId", "inherit"] : ["scene", "night", "preview", "swapPreview", "colourPreview"];
                if (
                    Object.keys(payload).some(
                        (key) => !allowed.includes(key),
                    ) ||
                    !("scene" in payload) ||
                    (deviceChange && !("device" in payload)) ||
                    (colourPresets && !("presets" in payload)) ||
                    (elementColour && (!("elementId" in payload) || !("channel" in payload) || !("colour" in payload))) ||
                    (elementColourPreset && (("elementId" in payload) === ("elementIds" in payload) ||
                        !("channel" in payload) || !("presetId" in payload))) ||
                    (presets && (!("presets" in payload) || !("defaultPresetId" in payload))) ||
                    (applyPreset && (!("elementId" in payload) || !("presetId" in payload))) ||
                    (defaults && !("defaults" in payload)) ||
                    (action && !("elementId" in payload)) ||
                    (typography && (("elementId" in payload) === ("elementIds" in payload) || !("typography" in payload))) ||
                    ((clock || date) && (!("elementId" in payload) || !("source" in payload))) ||
                    (secondsSize && (!("elementId" in payload) || !("size" in payload))) ||
                    (labelText && (!("elementId" in payload) || !("text" in payload))) ||
                    (divider && (!("elementId" in payload) || !("symbol" in payload))) ||
                    (adding && !("source" in payload)) ||
                    (addSwap && (typeof payload.anchorId !== "string" || ("source" in payload) === ("icon" in payload))) ||
                    (activityGraph && (!("elementId" in payload) || !("enabled" in payload))) ||
                    (watchFont && !("family" in payload)) ||
                    (inheritFont && (!("elementId" in payload) || !("inherit" in payload)))
                )
                    return sendError(
                        response,
                        400,
                        "The request has unsupported or missing fields.",
                    );
                if ("preview" in payload) {
                    try { payload.preview = parsePreviewScenario(payload.preview); }
                    catch { throw new RequestError(400, "Choose valid preview values."); }
                }
                if (exporting) validateEditableMetadata(payload);
                if (!exporting) {
                    const operation = action ?? (colourPresets ? "colour-presets" : elementColour ? "element-colour" : elementColourPreset ? "element-colour-preset" : presets ? "text-presets" : applyPreset ? "apply-text-preset" : defaults ? "text-defaults" : deviceChange ? "device" : refreshFonts ? "refresh-fonts" : typography ? "typography" : secondsSize ? "seconds-size" : labelText ? "label-text" : divider ? "divider" : date ? "date" : clock ? "clock" : activityGraph ? "activity-graph" : adding ? "add" : addSwap ? "add-swap"
                        : watchFont ? "watch-font" : inheritFont ? "inherit-font" : "layout");
                    const controller = operation === "layout" || operation === "add-swap" ? new AbortController() : undefined;
                    const disconnect = () => controller?.abort();
                    if (controller) {
                        response.once("close", disconnect);
                        if (response.destroyed) disconnect();
                    }
                    let result: WatchMapping;
                    try {
                        result = await callBridge<WatchMapping>(operation, payload, controller?.signal);
                    } finally {
                        if (controller) response.off("close", disconnect);
                    }
                    if (response.destroyed) return;
                    response.writeHead(200, {
                        "Content-Type": "application/json",
                        "Cache-Control": "no-store",
                    });
                    response.end(JSON.stringify(result));
                    return;
                }
                const controller = new AbortController();
                const disconnect = () => {
                    if (!response.writableFinished) controller.abort();
                };
                response.once("close", disconnect);
                if (response.destroyed) disconnect();
                try {
                    if (controller.signal.aborted) return;
                    const result = await compile(() => callBridge<{
                        application: string;
                        device: string;
                    }>("export", payload, controller.signal));
                    if (response.destroyed) return;
                    sendApplication(response, result.application, `Deets-${result.device}.prg`);
                } finally {
                    response.off("close", disconnect);
                }
            };
            void handle().catch((error) => {
                if (response.destroyed) return;
                if (!response.headersSent)
                    sendError(
                        response,
                        error instanceof RequestError ? error.status : error instanceof BridgeBusyError ? 503 : error instanceof GarminError ? 400 : 500,
                        error instanceof GarminError
                            ? error.message
                            : "The Garmin operation could not complete.",
                        error instanceof UploadedFontUnavailable ? error.family : undefined,
                    );
                else response.end();
            });
        });
    };
    return {
        name: "deets-garmin",
        configureServer: install,
        configurePreviewServer: install,
    };
}
