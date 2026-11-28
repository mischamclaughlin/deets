import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export type Operation = "device" | "label-text" | "activity-graph" | "layout" | "export" | "wireless-export" | "health" | "refresh-fonts" | "fit-box" | "typography" | "date" | "clock" | "add" | "watch-font" | "inherit-font" | "divider" | "seconds-size" | "text-defaults" | "apply-text-defaults" | "copy-element" | "delete-element" | "text-presets" | "apply-text-preset" | "colour-presets" | "element-colour" | "element-colour-preset";
export class GarminError extends Error {}

/** Python owns the proven raster/compiler boundary; no shell or key contents cross it. */
export function callBridge<T>(
    operation: Operation,
    payload: unknown,
    signal?: AbortSignal,
): Promise<T> {
    return new Promise((resolve, reject) => {
        signal?.throwIfAborted();
        // The compiler launches Java through a shell. On macOS, stop the
        // entire process group so a cancelled compile cannot outlive Python.
        const processGroup = !!signal && process.platform !== "win32";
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
        let settled = false;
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
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            clearTimeout(forceStop);
            signal?.removeEventListener("abort", abort);
            if (signal?.aborted) reject(signal.reason);
            else if (error) reject(error);
            else resolve(result as T);
        };
        const timer = setTimeout(
            () => {
                terminate("SIGKILL");
                finish(
                    new GarminError(
                        "The Garmin operation exceeded its time limit.",
                    ),
                );
            },
            operation === "export" || operation === "wireless-export" ? 135_000 : 20_000,
        );
        signal?.addEventListener("abort", abort, { once: true });
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
            output += chunk;
            if (output.length > 4_000_000) {
                terminate("SIGKILL");
                finish(
                    new GarminError(
                        "The Garmin response exceeded its size limit.",
                    ),
                );
            }
        });
        // Diagnostic machine paths and compiler output do not enter HTTP responses.
        child.stderr.resume();
        child.once("error", () =>
            finish(
                new GarminError(
                    "Python could not start the local Garmin bridge.",
                ),
            ),
        );
        child.once("close", (code) => {
            if (settled) return;
            if (signal?.aborted) return finish();
            if (code !== 0)
                return finish(
                    new GarminError(
                        "The local Garmin bridge could not complete the request.",
                    ),
                );
            try {
                const reply: { ok: boolean; result?: T; error?: string } =
                    JSON.parse(output);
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
            if (!signal?.aborted) finish(new GarminError("The Garmin bridge connection closed."));
        });
        child.stdin.end(JSON.stringify({ operation, payload }));
    });
}
