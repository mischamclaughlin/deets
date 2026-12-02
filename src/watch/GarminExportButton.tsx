import { useRef, useState } from "react";
import type { Scene } from "../../shared/scene.ts";
import type { DesignDocument } from "./design-file.ts";
import { downloadFile } from "./download-file.ts";
import { exportGarmin } from "./api.ts";
import { FileActionFeedback } from "./FileActionFeedback.tsx";
import "./GarminExportButton.css";

export function GarminExportButton({ scene, captureDesign, disabled = false }: {
    scene: Scene;
    captureDesign: () => Promise<DesignDocument>;
    disabled?: boolean;
}) {
    const running = useRef(false);
    const [phase, setPhase] = useState<"preparing" | "compiling">();
    const [result, setResult] = useState<{ scene: Scene; filename?: string; error?: string }>();
    const exporting = phase !== undefined;

    async function download() {
        if (running.current) return;
        running.current = true;
        setPhase("preparing");
        setResult(undefined);
        try {
            const snapshot = await captureDesign();
            setPhase("compiling");
            const program = await exportGarmin(snapshot.scene, undefined, snapshot.grid, snapshot.layout);
            const filename = `Deets-${snapshot.scene.device}.prg`;
            downloadFile(program, filename);
            setResult({ scene: snapshot.scene, filename });
        } catch (failure) {
            setResult({ scene, error: failure instanceof Error ? failure.message : "The Garmin export could not complete. Try again." });
        } finally {
            running.current = false;
            setPhase(undefined);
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
            {exporting && <p role="status">{phase === "compiling" ? "Compiling Garmin export…" : "Preparing Garmin export…"}</p>}
            {result?.filename && <p role="status">Download started for {result.filename}.
                {JSON.stringify(result.scene) !== JSON.stringify(scene) && " Export again to include your latest canvas changes."}</p>}
            {result?.error && <p role="alert">{result.error}</p>}
        </FileActionFeedback>}
    </div>;
}
