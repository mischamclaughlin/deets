import { useId, type SetStateAction } from "react";
import type { Scene } from "../../shared/scene.ts";
import { commonValue } from "./selection-values.ts";
import "./TextAlignmentControls.css";

const groups = [
    { key: "align", label: "Horizontal", options: [
        { value: "left", label: "Left" }, { value: "centre", label: "Centre" }, { value: "right", label: "Right" },
    ] },
    { key: "verticalAlign", label: "Vertical", options: [
        { value: "top", label: "Top" }, { value: "middle", label: "Middle" }, { value: "bottom", label: "Bottom" },
    ] },
] as const;

export function TextAlignmentControls({ scene, elementIds, onSceneChange }: {
    scene: Scene;
    elementIds: readonly string[];
    onSceneChange: (scene: SetStateAction<Scene>) => void;
}) {
    const ids = new Set(elementIds);
    const selected = scene.elements.filter((element) => ids.has(element.id));
    const id = useId();
    return <div className="text-alignment-controls">
        {groups.map(({ key, label, options }) => {
            const alignment = commonValue(selected.map((element) => key === "align" ? element.align
                : element.verticalAlign ?? (element.source === "divider" ? element.dividerPosition ?? "middle" : undefined)));
            return <div key={key} className="text-alignment-control">
                <span id={`${id}-${key}`}>{label}</span>
                <div className="text-alignment-options" role="group" aria-labelledby={`${id}-${key}`}>
                    {options.map(({ value, label: option }) => <button key={value} type="button"
                        aria-pressed={alignment === value}
                        onClick={() => onSceneChange((current) => current !== scene ? current : {
                            ...current,
                            elements: current.elements.map((element) => ids.has(element.id) && element[key] !== value
                                ? { ...element, [key]: value } : element),
                        })}>{option}</button>)}
                </div>
            </div>;
        })}
    </div>;
}
