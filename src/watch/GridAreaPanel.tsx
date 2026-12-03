import { SettingsGroup } from "./SettingsGroup.tsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ActivityAddOptions, Scene } from "../../shared/scene.ts";
import { addElement, mapWatch } from "./api.ts";
import type { GridArea } from "./grid-area.ts";
import { placeElementsInArea, placeGroupInArea, type GroupAreaPlacement } from "./grid-area-placement.ts";
import { elementName } from "./element-name.ts";
import { ElementPicker } from "./ElementPicker.tsx";
import { ColourInput } from "./ColourInput.tsx";
import { fillGridArea } from "./grid-area-fill.ts";
import type { LibrarySource } from "./library-catalogue.ts";
import type { GridSettings } from "./grid.ts";
import { getGridSubdivision, gridAreaSubdivisionKey, gridSubdivisionCells, maxGridSubdivisionCount, maxGridSubdivisionGap,
    rememberGridPlacementAnchor, resizeGridSubdivision, setGridSubdivision, type GridSubdivision } from "./grid-subdivision.ts";
import { SliderValue } from "./SliderValue.tsx";
import { SpacingControls } from "./SpacingControls.tsx";
import type { SpacingMode } from "./layout-geometry.ts";
import type { DesignDocument } from "./design-file.ts";
import "./ElementPicker.css";
import "./GridAreaPanel.css";
import { isSelectionLocked, linkedElementIds, type EditorLayout } from "./editor-layout.ts";

type PlacementMode = GroupAreaPlacement["mode"];

export function GridAreaPanel({ scene, layout, grid, revision, area, areas, selectionError, onGridChange, onDocumentChange, onSelect, onSelectParent }: {
    scene: Scene;
    layout?: EditorLayout;
    grid: GridSettings;
    revision: number;
    area?: GridArea;
    areas: readonly GridArea[];
    selectionError?: string;
    onGridChange: (grid: GridSettings) => void;
    onDocumentChange: (update: (document: DesignDocument) => DesignDocument) => void;
    onSelect: (id: string) => void;
    onSelectParent?: () => void;
}) {
    const areaCount = areas.length;
    const placementHint = `${areaCount > 1 ? "Use the combined rectangle" : "Use this area"} as the element’s box. Text size stays unchanged.`;
    const [existing, setExisting] = useState("");
    const [mode, setMode] = useState<PlacementMode>("keep");
    const [spacing, setSpacing] = useState<SpacingMode>("between");
    const [lastPlacement, setLastPlacement] = useState<{ choice: string; areaKey?: string }>();
    const [open, setOpen] = useState(false);
    const [adding, setAdding] = useState<LibrarySource>();
    const [pending, setPending] = useState<"fill" | "place">();
    const busy = pending !== undefined;
    const [error, setError] = useState<string>();
    const [fillColour, setFillColour] = useState(0x356e84);
    const [followEdges, setFollowEdges] = useState(true);
    const fillFollowsEdges = !area || followEdges;
    const request = useRef<AbortController | undefined>(undefined);
    const latest = useRef({ scene, areas, layout, revision, grid });
    useLayoutEffect(() => { latest.current = { scene, areas, layout, revision, grid }; }, [scene, areas, layout, revision, grid]);
    useEffect(() => () => request.current?.abort(), []);

    const subdivision = area && getGridSubdivision(grid, area);
    const cells = area && subdivision ? gridSubdivisionCells(area.box, subdivision) : [];
    const maxGap = area && subdivision ? maxGridSubdivisionGap(area.box, subdivision.rows, subdivision.columns) : 0;
    const group = layout?.groups.find((item) => existing === `group:${item.id}`);
    const element = scene.elements.find((item) => existing === `element:${item.id}`);
    const elementLocked = element && isSelectionLocked(linkedElementIds(scene, element.id), layout);
    const areaKey = area && gridAreaSubdivisionKey(area);
    const placeAgain = lastPlacement?.choice === existing && lastPlacement.areaKey === areaKey;
    const canReset = subdivision && (subdivision.rows !== 1 || subdivision.columns !== 1 || subdivision.gap !== 0);

    function changeSubdivision(change: Partial<Pick<GridSubdivision, "rows" | "columns" | "gap">>) {
        if (!area || !subdivision) return;
        try {
            onGridChange(setGridSubdivision(grid, area, resizeGridSubdivision(area.box, subdivision, change)));
            setError(undefined);
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "The subdivision could not be saved.");
        }
    }

    function dismiss() {
        request.current?.abort();
        request.current = undefined;
        setOpen(false);
        setAdding(undefined);
        setPending(undefined);
    }
    async function validateEdit(action: "fill" | "place",
        edit: (signal: AbortSignal) => Promise<{ next: Scene; nextGrid?: GridSettings; id?: string }>, source?: LibrarySource) {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setPending(action);
        setAdding(source);
        setError(undefined);
        try {
            const { next, nextGrid = grid, id } = await edit(controller.signal);
            const placed = next === scene ? scene : (await mapWatch(next, false, controller.signal)).scene;
            if (controller.signal.aborted) return;
            const current = latest.current;
            if (current.scene !== scene || current.areas !== areas || current.layout !== layout ||
                current.grid !== grid || current.revision !== revision)
                throw new Error("The canvas or grid area changed. Try placing it again.");
            if (placed !== scene || nextGrid !== grid) {
                let accepted = false;
                onDocumentChange((document) => {
                    if (document.scene !== scene || document.grid !== grid || document.layout !== layout) return document;
                    accepted = true;
                    return { ...document, scene: placed, grid: nextGrid };
                });
                if (!accepted) throw new Error("The canvas or grid area changed. Try placing it again.");
            }
            if (id) onSelect(id);
            else if (group) setLastPlacement({ choice: existing, areaKey });
        } catch (failure) {
            if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "The grid area could not be edited.");
        } finally {
            if (request.current === controller) {
                request.current = undefined;
                setPending(undefined);
                setAdding(undefined);
            }
        }
    }
    function place(source?: LibrarySource, options?: ActivityAddOptions) {
        if (!area) return;
        return validateEdit("place", async (signal) => {
            if (group && !source) {
                if (mode === "cells" && !cells.length)
                    throw new Error("Reduce Rows, Columns or Gap until the cells fit.");
                const placement: GroupAreaPlacement = mode === "keep" ? { mode }
                    : mode === "cells" ? { mode, cells }
                    : { mode, spacing, gap: subdivision?.gap ?? 0 };
                const next = placeGroupInArea(scene, layout, group.id, area.box, placement);
                return { next, nextGrid: rememberGridPlacementAnchor(grid, area) };
            }
            const next = source ? (await addElement(scene, source, signal, options)).scene : scene;
            const ids = source ? next.elements.filter((item) => !scene.elements.some((element) => element.id === item.id)).map((item) => item.id)
                : element ? [element.id] : [];
            return { next: placeElementsInArea(next, ids, area.box, layout), id: ids[0] };
        }, source);
    }
    function fill() {
        return validateEdit("fill", async () => {
            const id = `fill-${crypto.randomUUID()}`;
            return { next: fillGridArea(scene, area?.box, areas, fillColour, fillFollowsEdges, id), id };
        });
    }
    return <SettingsGroup title={area?.parentArea ? "Selected subdivision cell" : areaCount > 1 ? `${areaCount} grid areas selected` : "Selected grid area"}
        meta={area && `${area.box.width} × ${area.box.height} px`} contentClassName="grid-area-panel" busy={busy}
        tooltip={area && "Scroll vertically over the placement box to adjust rows. Scroll horizontally or hold Shift while scrolling to adjust columns. Drag a divider to resize the adjoining cells."}>
        {(onSelectParent || areaKey !== undefined) && <div className="grid-area-selection-actions">
            {onSelectParent && <button type="button" disabled={busy} onClick={onSelectParent}>Select parent area</button>}
            {areaKey !== undefined && <button type="button" disabled={busy || !canReset}
                data-tooltip="Restore one row, one column and zero gap in this area."
                onClick={() => changeSubdivision({ rows: 1, columns: 1, gap: 0 })}>Reset grid</button>}
        </div>}
        {selectionError && <p className="grid-area-selection-status" role="status">{selectionError}</p>}
        {area && subdivision && <div className="grid-area-subdivision" role="group" aria-label="Grid area subdivisions">
            {(["rows", "columns"] as const).map((axis) => {
                const maximum = Math.max(subdivision[axis], Math.min(maxGridSubdivisionCount, axis === "rows" ? area.box.height : area.box.width));
                return <label className="font-choice" key={axis}>{axis === "rows" ? "Rows" : "Columns"}
                    <select value={subdivision[axis]} disabled={busy} onChange={(event) => changeSubdivision({ [axis]: Number(event.currentTarget.value) })}>
                        {Array.from({ length: maximum }, (_, index) => <option key={index}>{index + 1}</option>)}
                    </select>
                </label>;
            })}
            <div className="grid-area-gap"><span>Gap</span>
                <SliderValue label="Gap" value={subdivision.gap} min={0} max={maxGap} disabled={busy}
                    onChange={(gap) => changeSubdivision({ gap })} />
            </div>
        </div>}
        {subdivision && !cells.length && <p className="grid-area-selection-status" role="status">Reduce Rows, Columns or Gap until the cells fit.</p>}
        <label className="font-choice">Existing element or group
            <select value={group || element ? existing : ""} disabled={busy || !area} onChange={(event) => {
                setExisting(event.currentTarget.value);
                setMode("keep");
                setSpacing("between");
                setError(undefined);
            }}>
                <option value="">Choose an element or group…</option>
                {!!layout?.groups.length && <optgroup label="Groups">
                    {layout.groups.map((item) => <option key={item.id} value={`group:${item.id}`}>{item.name}</option>)}
                </optgroup>}
                <optgroup label="Elements">
                    {scene.elements.filter((item) => item.source !== "secondsRing").map((item) =>
                        <option key={item.id} value={`element:${item.id}`} disabled={isSelectionLocked(linkedElementIds(scene, item.id), layout)}>{elementName(scene, item.id)}</option>)}
                </optgroup>
            </select>
        </label>
        {group && <label className="font-choice">Placement layout
            <select value={mode === "row" || mode === "column" ? "spacing" : mode} disabled={busy || !area} onChange={(event) => {
                const choice = event.currentTarget.value;
                setMode(choice === "keep" || choice === "cells" ? choice : "row");
                setError(undefined);
            }}>
                <option value="keep">Keep arrangement</option>
                <option value="cells">Use cells</option>
                <option value="spacing">Space in a row or column</option>
            </select>
        </label>}
        {group && (mode === "row" || mode === "column") && <SpacingControls axis={mode} selected={spacing} disabled={busy || !area}
            onAxisChange={(axis) => { setMode(axis); setError(undefined); }}
            onSpacing={(choice) => { setSpacing(choice); setError(undefined); }} />}
        <div className="grid-area-actions">
            <button type="button" disabled={busy || !area || (!group && (!element || elementLocked))}
                data-tooltip={group ? "Place the selected group in this area." : placementHint}
                onClick={() => void place()}>{pending === "place" && !adding ? "Placing…" : group ? (placeAgain ? "Place again" : "Place group") : "Place element"}</button>
            {!open && error && <p className="grid-area-selection-status" role="alert">{error}</p>}
            <button type="button" disabled={busy || !area || scene.elements.length >= 40} aria-haspopup="dialog" aria-expanded={open} data-tooltip={placementHint}
                onClick={() => { setError(undefined); setOpen(true); }}>Add from library</button>
        </div>
        <div className="grid-area-actions">
            <ColourInput label="Fill colour" value={fillColour} onChange={setFillColour} disabled={busy} />
            <label className="font-choice">Fill shape
                <select value={fillFollowsEdges ? "edges" : "box"} disabled={busy}
                    onChange={(event) => setFollowEdges(event.currentTarget.value === "edges")}>
                    <option value="edges">Follow area edges</option>
                    <option value="box" disabled={!area}>Placement box</option>
                </select>
            </label>
            <button type="button" disabled={busy || scene.elements.length >= 40}
                onClick={() => void fill()}>{pending === "fill" ? "Filling…" : "Fill area"}</button>
        </div>
        {open && <ElementPicker scene={scene} adding={adding} error={error} onAdd={(source, options) => void place(source, options)} onDismiss={dismiss} />}
    </SettingsGroup>;
}
