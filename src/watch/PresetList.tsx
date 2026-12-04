import { useId, type ReactNode } from "react";
import "./PresetList.css";

export function PresetList<Preset extends { id: string; name: string }>({ label, presets, expandedId, onToggle, preview, children, disabled }: {
    label: string;
    presets: readonly Preset[];
    expandedId: string | undefined;
    onToggle: (id: string | undefined) => void;
    preview?: (preset: Preset) => ReactNode;
    children: ReactNode;
    disabled?: boolean;
}) {
    const listId = useId();
    if (!presets.length) return null;
    return <ul className="preset-list" aria-label={label}>
        {presets.map((preset) => {
            const id = `${listId}-${preset.id}`;
            const expanded = expandedId === preset.id;
            return <li key={preset.id}>
                <button type="button" className="preset-row" aria-label={preset.name || "Unnamed preset"} aria-expanded={expanded}
                    aria-controls={id} disabled={disabled} onClick={() => onToggle(expanded ? undefined : preset.id)}>
                    <span className="preset-name">{preset.name || "Unnamed preset"}</span>
                    {preview?.(preset)}
                </button>
                <div id={id} className="preset-editor" hidden={!expanded}>{expanded && children}</div>
            </li>;
        })}
    </ul>;
}
