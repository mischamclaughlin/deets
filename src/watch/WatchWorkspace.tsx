import { PreviewScenarioPanel } from "./PreviewScenarioPanel.tsx";
import { PreviewSizeCalibration } from "./PreviewSizeCalibration.tsx";
import type { PreviewScenario } from "./preview-scenario.ts";
import { useId, useState, type ReactNode, type ComponentProps } from "react";
import { type LinearGridAxis } from "./grid.ts";
import { devices } from "../../shared/scene.ts";
import { elementLabel } from "./element-label.ts";
import { WatchCanvas } from "./WatchCanvas.tsx";
import { WorkspaceIcon } from "./WorkspaceIcon.tsx";
import { WatchDeviceFrame } from "./WatchDeviceFrame.tsx";
import { CanvasSettingsMenu } from "./CanvasSettingsMenu.tsx";
import { isPreviewStrap, strapFinishes, type PreviewStrap } from "./preview-strap.ts";
import { EditZoomControl, EditZoomStage } from "./EditZoom.tsx";
import "./workspace.css";

type Props = ComponentProps<typeof WatchCanvas> & {
    hidden?: boolean;
    onToggleSnapping: () => void;
    canAddLine: boolean;
    onAddLine: (axis: LinearGridAxis) => void;
    gridSelectionEnabled: boolean;
    onToggleGridSelection: () => void;
    canvasSettings: Omit<ComponentProps<typeof CanvasSettingsMenu>, "disabled">;
    fileActions?: ReactNode;
    editRevision?: number;
    canUndo?: boolean;
    canRedo?: boolean;
    onUndo?: () => void;
    onRedo?: () => void;
};

/** Viewing options stay outside the typed scene and Garmin export protocol. */
export function WatchWorkspace({ scene, hidden, onToggleSnapping, canAddLine, onAddLine, gridSelectionEnabled, onToggleGridSelection, canvasSettings, fileActions, editRevision, canUndo, canRedo, onUndo, onRedo, ...canvasProps }: Props) {
    const [preview, setPreview] = useState(false);
    const [zoom, setZoom] = useState(100);
    const [pan, setPan] = useState(false);
    const [night, setNight] = useState(false);
    const [scenario, setScenario] = useState<PreviewScenario>();
    const [strap, setStrap] = useState<PreviewStrap>("original");
    const [realSize, setRealSize] = useState(false);
    const [measuredWidth, setMeasuredWidth] = useState<number>();
    const [previewPanel, setPreviewPanel] = useState<"values" | "calibration">();
    const valuesPanelId = useId();
    const calibrationPanelId = useId();
    const showRealSize = preview && realSize;
    const size = devices[scene.device];
    const usable = size - (scene.edgeInset ?? 0) * 2;

    return <main className="watch-workspace" hidden={hidden} aria-label="Watch face canvas" data-preview={preview} data-real-size={showRealSize}>
        <div className="workspace-controls">
            <header className="editor-toolbar workspace-toolbar" aria-label="Canvas controls">
                <div className="workspace-segment" role="group" aria-label="Canvas mode">
                    <button type="button" aria-label="Edit" data-tooltip="Edit" aria-pressed={!preview} onClick={() => {
                        setPreview(false);
                        setPreviewPanel(undefined);
                    }}>
                        <WorkspaceIcon kind="edit" />
                    </button>
                    <button type="button" aria-label="Preview" data-tooltip="Preview" aria-pressed={preview} onClick={() => setPreview(true)}>
                        <WorkspaceIcon kind="preview" />
                    </button>
                </div>
                <div className="workspace-segment" role="group" aria-label="Edit history">
                    <button type="button" onClick={canUndo ? onUndo : undefined} aria-disabled={!canUndo}
                        aria-label="Undo" data-tooltip="Undo (⌘/Ctrl+Z)" aria-keyshortcuts="Meta+Z Control+Z">
                        <WorkspaceIcon kind="undo" />
                    </button>
                    <button type="button" onClick={canRedo ? onRedo : undefined} aria-disabled={!canRedo}
                        aria-label="Redo" data-tooltip="Redo (⌘/Ctrl+Shift+Z)" aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z Control+Y">
                        <WorkspaceIcon kind="redo" />
                    </button>
                </div>
                <div className="workspace-segment" role="group" aria-label="Preview appearance">
                    <button type="button" aria-label="Day" data-tooltip="Day" aria-pressed={!night} onClick={() => setNight(false)}>
                        <WorkspaceIcon kind="sun" />
                    </button>
                    <button type="button" aria-label="Night" data-tooltip="Night" aria-pressed={night} onClick={() => setNight(true)}>
                        <WorkspaceIcon kind="moon" />
                    </button>
                </div>
                <div className="workspace-file-actions" role="group" aria-label="Import and export">
                    {fileActions}
                </div>
            </header>
            {preview && <>
                <div className="preview-controls" role="group" aria-label="Watch preview">
                    <button type="button" className="workspace-snap" aria-expanded={previewPanel === "values"}
                        aria-controls={valuesPanelId} onClick={() => setPreviewPanel(previewPanel === "values" ? undefined : "values")}>
                        Preview values{scenario ? " · Custom" : ""}
                    </button>
                    <button type="button" className="workspace-snap" aria-pressed={realSize} onClick={() => {
                        setRealSize(!realSize);
                        if (previewPanel === "calibration") setPreviewPanel(undefined);
                    }}>Preview real size</button>
                    {realSize && <button type="button" className="workspace-snap" aria-expanded={previewPanel === "calibration"}
                        aria-controls={calibrationPanelId} onClick={() => setPreviewPanel(previewPanel === "calibration" ? undefined : "calibration")}>
                        {measuredWidth === undefined ? "Calibrate display" : "Display calibrated"}
                    </button>}
                    <label className="preview-strap">Strap
                        <select value={strap} onChange={(event) => {
                            const value = event.currentTarget.value;
                            if (isPreviewStrap(value)) setStrap(value);
                        }}>
                            <option value="original">Original</option>
                            {Object.entries(strapFinishes).map(([id, finish]) => <option key={id} value={id}>{finish.label}</option>)}
                        </select>
                    </label>
                </div>
                <PreviewScenarioPanel id={valuesPanelId} hidden={previewPanel !== "values"} value={scenario} onChange={setScenario} />
                {realSize && <PreviewSizeCalibration id={calibrationPanelId} hidden={previewPanel !== "calibration"}
                    measuredWidth={measuredWidth} onChange={setMeasuredWidth} />}
            </>}
        </div>
        <div className="watch-stage">
            <EditZoomStage value={zoom} preview={preview} pan={pan}
                selectedLabel={canvasProps.selectedElementId ? elementLabel(scene, canvasProps.selectedElementId) : undefined}>
            <WatchDeviceFrame device={scene.device} active={preview} strap={strap} realSize={showRealSize} measuredWidth={measuredWidth}>
            <WatchCanvas key={editRevision} {...canvasProps} scene={scene} night={night} previewScenario={preview ? scenario : undefined}
                showAreas={!preview}
                showCircumference={!preview && canvasProps.showCircumference}
                showGuideLines={!preview && canvasProps.showGuideLines}
                grid={preview && canvasProps.grid ? { ...canvasProps.grid, visible: false } : canvasProps.grid} />
            </WatchDeviceFrame>
            </EditZoomStage>
        </div>
        <footer className="workspace-footer">
            <div className="canvas-context">
                {preview ? <div className="canvas-selection">
                    <span className="context-dot" aria-hidden="true" />
                    {night ? "Night" : "Day"} preview
                </div> : <EditZoomControl value={zoom} pan={pan} onPan={setPan} onChange={(value) => {
                    if (value === 100) setPan(false);
                    setZoom(value);
                }} />}
                <div className="canvas-edit-controls" role="group" aria-label="Canvas editing">
                    <button type="button" className="workspace-snap canvas-icon-button" aria-label="Snapping" aria-pressed={canvasProps.snapEnabled ?? false}
                        disabled={preview} onClick={onToggleSnapping} data-tooltip="Toggle snapping while editing">
                        <WorkspaceIcon kind="snap" />
                    </button>
                    <button type="button" className="workspace-snap canvas-icon-button" aria-label="Select grid lines" aria-pressed={gridSelectionEnabled}
                        disabled={preview} onClick={onToggleGridSelection}
                        data-tooltip="Select grid lines. Turn off to select elements through them; guides remain visible and available for snapping.">
                        <WorkspaceIcon kind="grid-select" />
                    </button>
                    <div className="canvas-guide-actions" role="group" aria-label="Add grid lines">
                        <button type="button" className="workspace-snap canvas-icon-button canvas-guide-button" disabled={preview || !canAddLine}
                            aria-label="Add horizontal line" data-tooltip="Add horizontal line" onClick={() => onAddLine("rows")}>
                            <WorkspaceIcon kind="add-horizontal" />
                        </button>
                        <button type="button" className="workspace-snap canvas-icon-button canvas-guide-button" disabled={preview || !canAddLine}
                            aria-label="Add vertical line" data-tooltip="Add vertical line" onClick={() => onAddLine("columns")}>
                            <WorkspaceIcon kind="add-vertical" />
                        </button>
                    </div>
                    <CanvasSettingsMenu {...canvasSettings} disabled={preview} />
                </div>
            </div>
            <div className="canvas-info">
                <span id="canvas-dimensions">{size} × {size} px · {usable} px usable diameter</span>
                <p className="canvas-shortcuts">{preview ? "Return to Edit to select and move elements" : <><kbd>←</kbd><kbd>↑</kbd><kbd>↓</kbd><kbd>→</kbd> Move <span>·</span> <kbd>Shift</kbd> 10 px <span>·</span> <kbd>Alt</kbd> Bypass snapping</>}</p>
                {preview && <span className="canvas-view-note">{showRealSize
                    ? measuredWidth === undefined ? "Approximate real size" : "Calibrated real size"
                    : "Guides hidden · Preview only"}</span>}
            </div>
        </footer>
    </main>;
}
