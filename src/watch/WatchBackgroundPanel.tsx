import { HelpTooltip } from "./HelpTooltip.tsx";
import type { Scene } from "../../shared/scene.ts";
import { ColourInput } from "./ColourInput.tsx";

/** The background belongs to the native scene, independently of the app theme. */
export function WatchBackgroundPanel({ scene, onSceneChange }: {
    scene: Scene;
    onSceneChange: (scene: Scene) => void;
}) {
    const nightBackground = scene.nightBackground ?? 0;
    return <section className="watch-background-panel" aria-labelledby="watch-background-heading">
        <h2 id="watch-background-heading"><span className="help-tooltip-label">Watch background
            <HelpTooltip label="About watch backgrounds" text="Dark colours can look black at low watch brightness. Try a lighter shade or raise the watch brightness. Night applies in low-power mode. A non-black Night background may blank Garmin’s always-on display." />
        </span></h2>
        <ColourInput label="Day background colour" value={scene.background}
            onChange={(background) => onSceneChange({ ...scene, background })} />
        <ColourInput label="Night background colour" value={nightBackground}
            onChange={(colour) => {
                if (colour !== nightBackground) onSceneChange({ ...scene, nightBackground: colour });
            }} />
    </section>;
}
