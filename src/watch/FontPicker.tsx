import { useRef, useState } from "react";
import watchFonts from "../../shared/watch-fonts.json" with { type: "json" };
import { uploadFont } from "./api.ts";

export interface UploadedFont { id: string; name: string }

/** Included and local uploaded families share the same native font pipeline. */
export function FontPicker({ family, onChange, uploads, onUpload, disabled = false }: {
    family: string;
    onChange: (family: string) => void;
    uploads: UploadedFont[];
    onUpload: (font: UploadedFont) => void;
    disabled?: boolean;
}) {
    const input = useRef<HTMLInputElement>(null);
    const [uploading, setUploading] = useState(false);
    const [error, setError] = useState<string>();
    const selectedFamily = watchFonts.find(({ styles }) => styles.some(({ id }) => id === family));
    const locked = disabled || uploading;
    return <>
        <label className="font-choice">
            Font
            <select value={selectedFamily?.id ?? family} disabled={locked} onChange={(event) => {
                const id = event.target.value;
                onChange(watchFonts.find((font) => font.id === id)?.defaultStyle ?? id);
            }}>
                {watchFonts.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                {family.startsWith("upload:") && !uploads.some((font) => font.id === family) &&
                    <option value={family}>Uploaded font</option>}
                {uploads.map((font) => <option key={font.id} value={font.id}>{font.name}</option>)}
            </select>
        </label>
        {selectedFamily && <label className="font-choice font-style-choice">
            Style
            <select value={family} disabled={locked} onChange={(event) => onChange(event.target.value)}>
                {selectedFamily.styles.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
        </label>}
        <input ref={input} type="file" accept=".ttf,.otf" hidden onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            setUploading(true);
            setError(undefined);
            void uploadFont(file).then((font) => {
                onUpload(font);
                onChange(font.id);
            }).catch((failure) => {
                setError(failure instanceof Error ? failure.message : "The font could not be uploaded.");
            }).finally(() => setUploading(false));
        }} />
        <button className="font-upload" type="button" disabled={locked} onClick={() => input.current?.click()}>
            {uploading ? "Uploading…" : "Upload font…"}
        </button>
        {!disabled && <p className="upload-hint">TrueType (.ttf) or OpenType (.otf)</p>}
        {error && <p className="typography-status" role="alert">{error}</p>}
    </>;
}
