import type { Scene } from "../../shared/scene.ts";
import { ColourInput } from "./ColourInput.tsx";

/** The background belongs to the native scene, independently of the app theme. */
export function WatchBackgroundPanel({ scene, onSceneChange }: {
    scene: Scene;
    onSceneChange: (scene: Scene) => void;
}) {
    const nightBackground = scene.nightBackground ?? 0;
    return <section className="watch-background-panel" aria-labelledby="watch-background-heading">
        <h2 id="watch-background-heading">Watch background</h2>
        <ColourInput label="Day background colour" value={scene.background}
            onChange={(background) => onSceneChange({ ...scene, background })} />
        <ColourInput label="Night background colour" value={nightBackground}
            onChange={(colour) => {
                if (colour !== nightBackground) onSceneChange({ ...scene, nightBackground: colour });
            }} />
        <p className="control-hint">Night applies in low-power mode. Garmin may blank the always-on display with a non-black background.</p>
    </section>;
}
