import { useRef, useState } from "react";
import type { Scene } from "../../shared/scene.ts";
import type { EditorLayout } from "./editor-layout.ts";
import type { GridSettings } from "./grid.ts";
import { downloadFile } from "./download-file.ts";
import { exportGarmin } from "./api.ts";
import { FileActionFeedback } from "./FileActionFeedback.tsx";
import "./GarminExportButton.css";

export function GarminExportButton({ scene, grid, layout, disabled = false }: { scene: Scene; grid: GridSettings; layout?: EditorLayout; disabled?: boolean }) {
    const running = useRef(false);
    const [exporting, setExporting] = useState(false);
    const [result, setResult] = useState<{ scene: Scene; filename?: string; error?: string }>();

    async function download() {
        if (running.current) return;
        running.current = true;
        setExporting(true);
        setResult(undefined);
        const snapshot = structuredClone({ scene, grid, layout });
        try {
            const program = await exportGarmin(snapshot.scene, undefined, snapshot.grid, snapshot.layout);
            const filename = `Deets-${snapshot.scene.device}.prg`;
            downloadFile(program, filename);
            setResult({ scene, filename });
        } catch (failure) {
            setResult({ scene, error: failure instanceof Error ? failure.message : "The Garmin export could not complete. Try again." });
        } finally {
            running.current = false;
            setExporting(false);
        }
    }

    return <div className="garmin-export">
        <button type="button" className="workspace-file-button garmin-export-button" disabled={disabled || exporting}
            onClick={() => void download()} aria-busy={exporting}
            aria-label={exporting ? "Exporting…" : "Export Garmin"}
            data-tooltip="Export Garmin. Download this design as a compiled Garmin .prg file for the selected watch">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5" />
            </svg>
        </button>
        {(exporting || result) && <FileActionFeedback error={!!result?.error}
            dismiss={exporting ? undefined : () => setResult(undefined)}>
            {exporting && <p role="status">Compiling Garmin export…</p>}
            {result?.filename && <p role="status">Download started for {result.filename}.
                {result.scene !== scene && " Export again to include your latest canvas changes."}</p>}
            {result?.error && <p role="alert">{result.error}</p>}
        </FileActionFeedback>}
    </div>;
}
