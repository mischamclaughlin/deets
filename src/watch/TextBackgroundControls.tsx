import { useId, type SetStateAction } from "react";
import type { Scene } from "../../shared/scene.ts";
import { ColourInput } from "./ColourInput.tsx";
import { WorkspaceIcon } from "./WorkspaceIcon.tsx";
import { setTextBackground, supportsTextBackground } from "./text-background.ts";
import { commonValue } from "./selection-values.ts";
import "./TextBackgroundControls.css";

export function TextBackgroundControls({ scene, elementId, elementIds, onSceneChange }: {
    scene: Scene;
    elementId: string;
    elementIds?: readonly string[];
    onSceneChange: (scene: SetStateAction<Scene>) => void;
}) {
    const heading = useId();
    const ids = elementIds ?? [elementId];
    const elements = scene.elements.filter((item) => ids.includes(item.id));
    if (!elements.length || !elements.every((item) => supportsTextBackground(item.source))) return null;
    return <div className="text-background-controls" role="group" aria-labelledby={heading}>
        <h3 id={heading}>Text background</h3>
        {([false, true] as const).map((night) => {
            const label = night ? "Night" : "Day";
            const saved = elements.map((element) => night ? element.nightBackgroundColour : element.backgroundColour);
            const fill = commonValue(saved.map((colour) => colour !== undefined));
            const colour = commonValue(saved);
            const fallback = night ? scene.nightBackground ?? 0 : scene.background;
            return <div className="colour-channel text-background-channel" key={label}>
                <div className="text-background-heading">
                    <span className="colour-channel-heading"><WorkspaceIcon kind={night ? "moon" : "sun"} />{label}</span>
                    <label className="text-background-toggle">
                        <input type="checkbox" checked={fill === true} aria-checked={fill === undefined ? "mixed" : undefined}
                            aria-label={`${label} text background`}
                            ref={(input) => { if (input) input.indeterminate = fill === undefined; }}
                            onChange={(event) => {
                                const checked = event.target.checked;
                                onSceneChange((current) => {
                                    const targets = checked ? current.elements.filter((element) => ids.includes(element.id)
                                        && (night ? element.nightBackgroundColour : element.backgroundColour) === undefined).map((element) => element.id) : ids;
                                    return setTextBackground(current, targets, night, checked ? fallback : undefined);
                                });
                            }} />
                        Fill
                    </label>
                </div>
                {fill !== false && <ColourInput label={`${label} background colour`} value={colour}
                    onChange={(value) => onSceneChange((current) => setTextBackground(current, ids, night, value))} />}
            </div>;
        })}
    </div>;
}
