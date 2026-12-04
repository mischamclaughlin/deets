import { useId } from "react";
import type { TextDefaults } from "../../shared/scene.ts";
import { SliderValue } from "./SliderValue.tsx";
import { typographyControls } from "./typography.ts";

export function TextPresetMetrics({ metrics, onChange, disabled, labelPrefix = "" }: {
    metrics: TextDefaults;
    onChange: (changes: Partial<TextDefaults>) => void;
    disabled?: boolean;
    labelPrefix?: string;
}) {
    const id = useId();
    return typographyControls.map(({ key, label, min, max, unit }) => <div key={key} className="typography-control">
        <div className="control-heading">
            <label htmlFor={`${id}-${key}`}>{label}</label>
            <SliderValue label={labelPrefix + label} value={metrics[key]} min={min} max={max} unit={unit}
                disabled={disabled} onChange={(value) => onChange({ [key]: value })} />
        </div>
        <input id={`${id}-${key}`} type="range" min={min} max={max} step={1} value={metrics[key]} disabled={disabled}
            onChange={(event) => onChange({ [key]: Number(event.target.value) })} />
    </div>);
}
