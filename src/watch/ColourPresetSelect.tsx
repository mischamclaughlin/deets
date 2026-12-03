import type { ColourPreset } from "../../shared/scene.ts";

export function ColourPresetSelect({ label, presets, value, paired = false, disabled, onChange }: {
    label: string;
    presets: readonly ColourPreset[];
    value?: string;
    paired?: boolean;
    disabled?: boolean;
    onChange: (presetId: string | null) => void;
}) {
    if (!presets.length) return null;
    return <label className="font-choice">
        {label}
        <select value={value ?? "__mixed__"} disabled={disabled}
            onChange={(event) => onChange(event.target.value === "__custom__" ? null : event.target.value || null)}>
            {paired && <option value="" disabled>Choose preset…</option>}
            {value === undefined && <option value="__mixed__" disabled>Mixed</option>}
            <option value={paired ? "__custom__" : ""}>{paired ? "Custom (unlink both)" : "Custom"}</option>
            {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
        </select>
    </label>;
}
