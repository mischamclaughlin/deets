import { useId, useState, type ReactNode } from "react";

const colourHex = (colour: number) => `#${colour.toString(16).padStart(6, "0")}`;

export function ColourInput({ label, value, onChange, disabled = false, help }: {
    label: string;
    value: number | undefined;
    onChange: (value: number) => void;
    disabled?: boolean;
    help?: ReactNode;
}) {
    const id = useId();
    const [editing, setEditing] = useState<string>();
    const caption = <label htmlFor={id}>{label}</label>;
    return <div className="colour-control">
        {help ? <div className="help-tooltip-label">{caption}{help}</div> : caption}
        <div className="colour-inputs">
            <input type="color" value={colourHex(value ?? 0)} disabled={disabled}
                aria-label={`${label} picker${value === undefined ? " (mixed)" : ""}`}
                onChange={(event) => onChange(Number.parseInt(event.target.value.slice(1), 16))} />
            <input id={id} type="text" value={editing ?? (value === undefined ? "" : colourHex(value))}
                disabled={disabled} maxLength={7} placeholder={value === undefined ? "Mixed" : undefined}
                spellCheck={false} aria-invalid={editing !== undefined && (value !== undefined || editing !== "") && !/^#?[0-9a-fA-F]{6}$/.test(editing)}
                onFocus={(event) => setEditing(event.currentTarget.value)} onBlur={() => setEditing(undefined)}
                onChange={(event) => {
                    const text = event.target.value;
                    setEditing(text);
                    if (/^#?[0-9a-fA-F]{6}$/.test(text)) onChange(Number.parseInt(text.replace(/^#/, ""), 16));
                }} />
        </div>
    </div>;
}
