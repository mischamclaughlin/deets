import { SettingsGroup } from "./SettingsGroup.tsx";
import type { Scene } from "../../shared/scene.ts";
import { moveLayers, type LayerAction } from "./layers.ts";
import { useLayerChange } from "./useLayerChange.ts";
import "./LayerPanel.css";
import type { EditorLayout } from "./editor-layout.ts";

const actions: Array<{ action: LayerAction; description: string }> = [
    { action: "front", description: "Bring selected element to the front" },
    { action: "forward", description: "Move selected element forward one layer" },
    { action: "backward", description: "Move selected element backward one layer" },
    { action: "back", description: "Send selected element to the back" },
];

function LayerArrow({ action }: { action: LayerAction }) {
    const upwards = action === "front" || action === "forward";
    return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <g transform={upwards ? undefined : "rotate(180 12 12)"}>
            {action === "front" || action === "back" ? <path d="M5 4h14M12 20V9m-5 5 5-5 5 5" />
                : <path d="M12 20V5m-5 5 5-5 5 5" />}
        </g>
    </svg>;
}

export function LayerPanel({ scene, layout, elementIds, disabled, onSceneChange }: {
    scene: Scene;
    layout?: EditorLayout;
    elementIds: readonly string[];
    disabled: boolean;
    onSceneChange: (scene: Scene) => void;
}) {
    const positions = scene.elements.flatMap((element, index) => elementIds.includes(element.id) ? [scene.elements.length - index] : []);
    const multi = elementIds.length > 1;
    const layerPosition = multi ? positions.length : positions[0] ?? "–";
    const { apply, busy, message, error } = useLayerChange(scene, onSceneChange, layout);

    return <SettingsGroup title="Layer order" busy={busy}>
        <div className="layer-toolbar">
            <div className="control-heading"><span>{multi ? "Selected" : "Layer"}</span>
                <output aria-label={multi ? "Selected layer count" : "Layer position"} aria-live="polite">{`${layerPosition} of ${scene.elements.length}`}</output>
            </div>
            <div className="layer-actions">
                {actions.map(({ action, description }) => {
                    const label = multi ? description.replace("selected element", "selected elements") : description;
                    const next = moveLayers(scene, elementIds, action);
                    return <button key={action} type="button" aria-label={label} data-tooltip={label}
                        disabled={disabled || busy || next === scene}
                        onClick={() => void apply(next)}><LayerArrow action={action} /></button>;
                })}
            </div>
        </div>
        {message && <p className={error ? "typography-status" : "layers-announcement"} role={error ? "alert" : "status"}>{message}</p>}
    </SettingsGroup>;
}
