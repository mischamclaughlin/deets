import { useId, useState } from "react";
import { calibrationLineMm } from "./preview-size.ts";
import "./PreviewScenarioPanel.css";

export function PreviewSizeCalibration({ id, hidden, measuredWidth, onChange }: {
    id: string; hidden: boolean; measuredWidth?: number; onChange: (width?: number) => void;
}) {
    const [draft, setDraft] = useState(measuredWidth?.toString() ?? "");
    const instructionsId = useId();

    return <form id={id} hidden={hidden} className="preview-settings" onSubmit={(event) => {
        event.preventDefault();
        onChange(Number(draft));
    }}>
        <p id={instructionsId}>Measure the line with a ruler and enter its length. Recalibrate after changing display or zoom.</p>
        <div className="preview-ruler" style={{ width: `${calibrationLineMm}mm` }} aria-hidden="true" />
        <label>Measured length (mm)
            <input aria-describedby={instructionsId} type="number" inputMode="decimal" required min="10" max="200" step="any"
                value={draft} onChange={(event) => setDraft(event.target.value)} />
        </label>
        <div className="preview-scenario-actions">
            <button type="submit">Apply calibration</button>
            {measuredWidth !== undefined && <button type="button" onClick={() => {
                onChange(undefined);
                setDraft("");
            }}>Reset</button>}
        </div>
    </form>;
}
