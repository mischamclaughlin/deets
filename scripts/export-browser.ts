/** Capture the real WatchCanvas backing pixels through an isolated Chrome CDP session. */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { withChromePage } from "./chrome-page.ts";

const captureExpression = `(() => {
    const alert = document.querySelector('[role="alert"]');
    if (alert) return { error: alert.textContent || 'Watch canvas rendering failed.' };
    const canvas = document.querySelector('canvas[aria-label="Native-pixel Garmin watch face"]');
    if (!canvas || canvas.style.visibility !== 'visible' || !canvas.width || !canvas.height) return null;
    return { width: canvas.width, height: canvas.height, image: canvas.toDataURL('image/png') };
})()`;

/** Save native-resolution PNG pixels, excluding CSS guides, labels and device artwork. */
export async function captureCanvas(
    url: string,
    path: string,
    chromePath = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
): Promise<void> {
    await withChromePage(url, async (devtools, session) => {
        const deadline = Date.now() + 60_000;
        while (Date.now() < deadline) {
            let evaluated: Record<string, unknown>;
            try {
                evaluated = await devtools.request("Runtime.evaluate", {
                    expression: captureExpression, returnByValue: true,
                }, session);
            } catch (error) {
                if (error instanceof Error && /context.*destroyed|Cannot find context/i.test(error.message)) {
                    await delay(100);
                    continue;
                }
                throw error;
            }
            if (evaluated.exceptionDetails) throw new Error("The browser could not read the watch canvas pixels.");
            const value = (evaluated.result as { value?: { image?: string; error?: string } } | undefined)?.value;
            if (value?.error) throw new Error(value.error);
            if (value?.image) {
                const prefix = "data:image/png;base64,";
                if (!value.image.startsWith(prefix)) throw new Error("Chrome did not produce a canvas PNG.");
                const png = Buffer.from(value.image.slice(prefix.length), "base64");
                if (!png.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
                    throw new Error("Chrome returned invalid canvas PNG bytes.");
                await mkdir(dirname(path), { recursive: true });
                await writeFile(path, png, { flag: "wx" });
                return;
            }
            await delay(100);
        }
        throw new Error("The watch canvas did not render within 60 seconds.");
    }, chromePath);
}
