import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export type Operation = "device" | "label-text" | "activity-graph" | "layout" | "export" | "wireless-export" | "health" | "refresh-fonts" | "fit-box" | "typography" | "date" | "clock" | "add" | "add-swap" | "watch-font" | "inherit-font" | "divider" | "seconds-size" | "text-defaults" | "apply-text-defaults" | "copy-element" | "delete-element" | "text-presets" | "apply-text-preset" | "colour-presets" | "element-colour" | "element-colour-preset";
export class GarminError extends Error {}
export class BridgeBusyError extends GarminError {}
export class UploadedFontUnavailable extends GarminError {
    readonly family: string;
    constructor(message: string, family: string) {
        super(message);
        this.family = family;
    }
}

const MAX_WORKERS = 4;
const MAX_WAITING = 32;
let activeWorkers = 0;
const waiting = new Set<() => void>();

function acquireWorker(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (activeWorkers < MAX_WORKERS) {
        activeWorkers++;
        return Promise.resolve();
    }
    if (waiting.size >= MAX_WAITING)
        throw new BridgeBusyError("The Garmin bridge is busy. Try again.");
    return new Promise((resolve, reject) => {
        const start = () => {
            waiting.delete(start);
            signal?.removeEventListener("abort", abort);
            resolve();
        };
        const abort = () => {
            waiting.delete(start);
            reject(signal?.reason);
        };
        waiting.add(start);
        signal?.addEventListener("abort", abort, { once: true });
    });
}

/** Python owns the proven raster/compiler boundary; no shell or key contents cross it. */
export async function callBridge<T>(
    operation: Operation,
    payload: unknown,
    signal?: AbortSignal,
): Promise<T> {
    await acquireWorker(signal);
    try {
        signal?.throwIfAborted();
        return await runBridge<T>(operation, JSON.stringify({ operation, payload }), signal);
    } finally {
        const next = waiting.values().next().value;
        if (next) next();
        else activeWorkers--;
    }
}

function runBridge<T>(operation: Operation, input: string, signal?: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
        // Stop native subprocesses as well as Python when the worker is terminated.
        const processGroup = process.platform !== "win32";
        const child = spawn(
            process.env.DEETS_PYTHON ?? "python3",
            [
                fileURLToPath(
                    new URL("../garmin/tools/bridge.py", import.meta.url),
                ),
            ],
            {
                stdio: ["pipe", "pipe", "pipe"],
                detached: processGroup,
            },
        );
        let output = "";
        let failure: GarminError | undefined;
        let forceStop: ReturnType<typeof setTimeout> | undefined;
        function terminate(killSignal: NodeJS.Signals) {
            if (processGroup && child.pid) {
                try { process.kill(-child.pid, killSignal); }
                catch (error) {
                    if ((error as NodeJS.ErrnoException).code !== "ESRCH") child.kill(killSignal);
                }
            } else child.kill(killSignal);
        }
        const abort = () => {
            terminate("SIGTERM");
            forceStop = setTimeout(() => terminate("SIGKILL"), 1_500);
        };
        const finish = (error?: Error, result?: T) => {
            clearTimeout(timer);
            clearTimeout(forceStop);
            signal?.removeEventListener("abort", abort);
            if (signal?.aborted) reject(signal.reason);
            else if (error) reject(error);
            else resolve(result as T);
        };
        const timer = setTimeout(
            () => {
                failure ??= new GarminError("The Garmin operation exceeded its time limit.");
                terminate("SIGKILL");
            },
            operation === "export" || operation === "wireless-export" ? 135_000 : 20_000,
        );
        signal?.addEventListener("abort", abort, { once: true });
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
            if (failure) return;
            output += chunk;
            if (output.length > 4_000_000) {
                failure = new GarminError("The Garmin response exceeded its size limit.");
                terminate("SIGKILL");
            }
        });
        // Diagnostic machine paths and compiler output do not enter HTTP responses.
        child.stderr.resume();
        child.once("error", () => {
            failure ??= new GarminError("Python could not start the local Garmin bridge.");
        });
        child.once("close", (code) => {
            if (signal?.aborted || failure) return finish(failure);
            if (code !== 0)
                return finish(
                    new GarminError(
                        "The local Garmin bridge could not complete the request.",
                    ),
                );
            try {
                const reply: { ok: boolean; result?: T; error?: string; missingFont?: string } =
                    JSON.parse(output);
                if (reply.ok === false && typeof reply.missingFont === "string" && /^upload:[a-f0-9]{64}$/.test(reply.missingFont))
                    return finish(new UploadedFontUnavailable(reply.error ?? "Re-upload the original font file.", reply.missingFont));
                if (reply.ok !== true)
                    return finish(
                        new GarminError(
                            reply.error ?? "The Garmin request was rejected.",
                        ),
                    );
                finish(undefined, reply.result);
            } catch {
                finish(
                    new GarminError(
                        "The local Garmin bridge returned an invalid response.",
                    ),
                );
            }
        });
        child.stdin.on("error", () => {
            if (!signal?.aborted && !failure) {
                failure = new GarminError("The Garmin bridge connection closed.");
                terminate("SIGKILL");
            }
        });
        child.stdin.end(input);
    });
}
