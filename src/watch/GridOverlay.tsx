import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { gridLines, moveGridLines, type GridLine, type GridSettings } from "./grid.ts";
import { gridBoxOutline, mergeGridAreas } from "./grid-area-selection.ts";
import { getGridSubdivision, gridSubdivisionAreas, gridSubdivisionCells, gridSubdivisionSeams, moveGridSubdivisionSeam, refreshGridAreaSelection,
    resizeGridSubdivision, setGridSubdivision, type GridSubdivision, type GridSubdivisionAxis } from "./grid-subdivision.ts";
import { useGridAreaHover } from "./useGridAreaHover.ts";
import { selectGridArea, type GridArea } from "./grid-area.ts";
import type { Scene } from "../../shared/scene.ts";
import { snapGridLineToElements } from "./grid-snapping.ts";
import "./GridOverlay.css";

interface Props {
    size: number;
    inset: number;
    grid: GridSettings;
    mirror: boolean;
    scene: Scene;
    night?: boolean;
    snapToElements?: boolean;
    selectedIds?: string[];
    onSelect: (id: string | undefined, additive?: boolean) => void;
    onChange: (grid: GridSettings) => void;
    selectedArea?: GridArea;
    selectedAreas?: readonly GridArea[];
    onSelectArea?: (area: GridArea, additive?: boolean) => void;
}
interface DragOrigin {
    pointerId: number;
    start: { x: number; y: number };
    grid: GridSettings;
    latest: GridSettings;
}

type Drag = DragOrigin & (
    { kind: "guide"; line: GridLine; ids: string[] } |
    { kind: "subdivision"; area: GridArea; subdivision: GridSubdivision; axis: GridSubdivisionAxis; index: number; position: number }
);

interface WheelGesture {
    key: string;
    horizontal?: boolean;
    shift: boolean;
    time: number;
    x: number;
    y: number;
    lastStep: number;
    lastDirection: number;
}

function nativePoint(svg: SVGSVGElement, x: number, y: number) {
    const transform = svg.getScreenCTM();
    if (!transform) return;
    return new DOMPoint(x, y).matrixTransform(transform.inverse());
}

function insideBox(area: GridArea, point: { x: number; y: number }): boolean {
    const { x, y, width, height } = area.box;
    return point.x >= x && point.y >= y && point.x < x + width && point.y < y + height;
}

const pointer = (event: ReactPointerEvent<SVGSVGElement>) => nativePoint(event.currentTarget, event.clientX, event.clientY);

/** Editable annotations use native coordinates but never enter the exported scene. */
export function GridOverlay({ size, inset, grid, mirror, scene, night = false, snapToElements = false, selectedIds = [], onSelect, onChange, selectedArea, selectedAreas, onSelectArea }: Props) {
    const overlay = useRef<SVGSVGElement>(null);
    const drag = useRef<Drag | undefined>(undefined);
    const wheel = useRef<WheelGesture | undefined>(undefined);
    const [wheelError, setWheelError] = useState<{ grid: GridSettings; area: GridArea; message: string }>();
    const pointerFocus = useRef(false);
    const keyboardPoint = useRef<{ grid: GridSettings; point: { x: number; y: number } } | undefined>(undefined);
    const [preview, setPreview] = useState<GridSettings>();
    const previewAreas = useMemo(() => preview && selectedAreas
        ? refreshGridAreaSelection(size, inset, preview, selectedAreas, selectedArea) : selectedAreas,
    [preview, selectedArea, selectedAreas, size, inset]);
    const placementArea = useMemo(() => preview ? mergeGridAreas(size, inset, previewAreas ?? []).area : selectedArea,
        [preview, selectedArea, previewAreas, size, inset]);
    const filledAreas = placementArea ? [placementArea] : previewAreas ?? [];
    const subdivision = placementArea && getGridSubdivision(preview ?? grid, placementArea);
    const cells = placementArea && subdivision && (subdivision.rows > 1 || subdivision.columns > 1)
        ? gridSubdivisionCells(placementArea.box, subdivision) : [];
    const perimeter = useMemo(() => placementArea ? '' : gridBoxOutline(previewAreas?.map((area) => area.box) ?? []),
        [placementArea, previewAreas]);
    const radius = size / 2 - inset;
    const clip = useId();
    const selectionLevels = useMemo(() => {
        const levels: { area: GridArea; children: GridArea[] }[] = [];
        for (let area = selectedArea; area; area = area.parentArea)
            levels.push({ area, children: gridSubdivisionAreas(grid, area) });
        return levels;
    }, [grid, selectedArea]);
    const parent = placementArea?.parentArea;
    const parentCells = useMemo(() => parent ? gridSubdivisionAreas(preview ?? grid, parent) : [], [grid, parent, preview]);

    function subdivisionAt(point: { x: number; y: number }): GridArea | undefined {
        const level = selectionLevels.find(({ area }) => insideBox(area, point));
        if (!level || (!level.children.length && !level.area.parentArea)) return;
        return level.children.find((cell) => insideBox(cell, point)) ?? level.area;
    }

    const { hoveredArea, hoverAt, clearHover } = useGridAreaHover({
        size, inset, grid, scene, selectedArea, selectedAreas, enabled: !!onSelectArea, subdivisionAt,
    });
    const hover = hoveredArea?.path !== selectedArea?.path && !selectedAreas?.some((area) => (area.key ?? area.path) === (hoveredArea?.key ?? hoveredArea?.path)) ? hoveredArea : undefined;
    useLayoutEffect(() => {
        const svg = overlay.current;
        const surface = svg?.parentElement;
        const key = selectedArea?.subdivisionKey;
        if (!svg || !surface || !selectedArea || key === undefined) return;

        function clearWheel() { wheel.current = undefined; }

        function scroll(event: WheelEvent) {
            if (!svg || !selectedArea || key === undefined || !event.cancelable || drag.current ||
                event.ctrlKey || event.metaKey || event.altKey) return;
            const { box } = selectedArea;
            const point = nativePoint(svg, event.clientX, event.clientY);
            if (!point || !insideBox(selectedArea, point) || Math.hypot(point.x - size / 2, point.y - size / 2) > radius) {
                clearWheel();
                return;
            }
            const mode = event.deltaMode;
            if (!event.deltaX && !event.deltaY) return;
            event.preventDefault();

            const time = event.timeStamp;
            const previous = wheel.current;
            const gesture: WheelGesture = previous?.key === key && previous.shift === event.shiftKey && time - previous.time < 180
                ? previous : { key, shift: event.shiftKey, time, x: 0, y: 0, lastStep: -Infinity, lastDirection: 0 };
            wheel.current = gesture;
            gesture.time = time;
            const scale = mode === WheelEvent.DOM_DELTA_LINE ? 24 : mode === WheelEvent.DOM_DELTA_PAGE ? 100 : 1;
            gesture.x += event.deltaX * scale;
            gesture.y += event.deltaY * scale;
            // Pick the dominant axis after enough movement, then keep it for the gesture.
            const horizontal = gesture.horizontal ?? Math.abs(gesture.x) > Math.abs(gesture.y);
            const distance = horizontal ? gesture.x : gesture.y;
            const direction = Math.sign(distance);
            if (Math.abs(distance) < 56 || (direction === gesture.lastDirection && time - gesture.lastStep < 85)) return;
            gesture.horizontal = horizontal;
            gesture.x = 0;
            gesture.y = 0;
            gesture.lastStep = time;
            gesture.lastDirection = direction;
            const axis: GridSubdivisionAxis = horizontal || event.shiftKey ? "columns" : "rows";
            const current = getGridSubdivision(grid, selectedArea);
            const next = resizeGridSubdivision(box, current, { [axis]: current[axis] + direction });
            if (current[axis] === next[axis]) return;
            try {
                onChange(setGridSubdivision(grid, selectedArea, next));
                setWheelError(undefined);
            } catch (failure) {
                setWheelError({ grid, area: selectedArea, message: failure instanceof Error ? failure.message : "The subdivisions could not change." });
            }
        }

        // Artwork can receive wheel events when an undivided area sits below its hit targets.
        surface.addEventListener("wheel", scroll, { passive: false });
        surface.addEventListener("pointerleave", clearWheel);
        return () => {
            surface.removeEventListener("wheel", scroll);
            surface.removeEventListener("pointerleave", clearWheel);
        };
    }, [grid, onChange, radius, selectedArea, size]);

    function move(event: ReactPointerEvent<SVGSVGElement>) {
        const current = drag.current;
        const point = pointer(event);
        if (!current || current.pointerId !== event.pointerId || !point || radius <= 0) return;
        if (current.grid !== grid) return;
        if (current.kind === "subdivision") {
            const { area, subdivision, axis, index, position, start } = current;
            const delta = axis === "rows" ? point.y - start.y : point.x - start.x;
            const next = moveGridSubdivisionSeam(area.box, subdivision, axis, index, position + Math.round(delta), event.altKey);
            current.latest = setGridSubdivision(current.grid, area, next);
            setPreview(current.latest);
            return;
        }
        const { line, start } = current;
        let delta: number;
        if (line.axis === "rings") {
            delta = Math.hypot(point.x - size / 2, point.y - size / 2)
                - Math.hypot(start.x - size / 2, start.y - size / 2);
        } else {
            const vertical = line.axis === "columns";
            const curved = vertical ? grid.curvedColumns : grid.curvedRows;
            const cross = (vertical ? start.y : start.x) - size / 2;
            const factor = curved ? Math.max(0.05, Math.sqrt(Math.max(0, 1 - (cross / radius) ** 2))) : 1;
            delta = ((vertical ? point.x - start.x : point.y - start.y)) / factor;
        }
        // Quantise the displacement to native pixels, retaining the original subdivision.
        if (Math.round(delta) === 0) {
            current.latest = current.grid;
            setPreview(current.latest);
            return;
        }
        const desired = line.value + Math.round(delta) / radius;
        const snapped = snapGridLineToElements(scene, current.grid, line, desired, {
            enabled: snapToElements && !event.altKey, night,
        });
        current.latest = snapped === line.value ? current.grid
            : moveGridLines(size, inset, current.grid, current.ids, snapped - line.value, mirror);
        setPreview(current.latest);
    }
    function finish(event: ReactPointerEvent<SVGSVGElement>, commit: boolean) {
        if (drag.current?.pointerId !== event.pointerId) return;
        if (commit) move(event);
        const current = drag.current;
        drag.current = undefined;
        setPreview(undefined);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        if (commit && current?.grid === grid && current.latest !== grid) onChange(current.latest);
    }
    return <><svg ref={overlay} className="watch-grid grid-editor" viewBox={`0 0 ${size} ${size}`}
        role="group" aria-label="Editable grid. Shift-click to select several lines. Drag or use arrow keys to move; Delete removes the selection."
        onPointerDown={(event) => {
            if (event.button !== 0 || drag.current) return;
            clearHover();
            const start = pointer(event);
            if (!start) return;
            const node = event.target instanceof Element ? event.target : undefined;
            const handle = node?.closest<SVGGElement>("[data-subdivision-axis]");
            if (selectedArea && handle) {
                const axis = handle.dataset.subdivisionAxis as GridSubdivisionAxis;
                const index = Number(handle.dataset.subdivisionIndex);
                const subdivision = getGridSubdivision(grid, selectedArea);
                const position = gridSubdivisionSeams(selectedArea.box, subdivision, axis)[index];
                if (position === undefined) return;
                event.preventDefault();
                event.stopPropagation();
                handle.focus({ preventScroll: true });
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { kind: "subdivision", pointerId: event.pointerId, area: selectedArea,
                    subdivision, axis, index, position, start, grid, latest: grid };
                return;
            }
            const target = node?.closest<SVGGElement>("[data-grid-id]");
            const line = gridLines(size, inset, grid).find((item) => item.id === target?.dataset.gridId);
            if (!line) {
                if (!onSelectArea) return;
                const additive = event.shiftKey || event.metaKey || event.ctrlKey;
                const area = (!additive ? subdivisionAt(start) : undefined) ?? selectGridArea(size, inset, grid, start);
                if (!area) return;
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.querySelector<SVGCircleElement>(".grid-area-hit")?.focus({ preventScroll: true });
                keyboardPoint.current = { grid, point: { x: start.x, y: start.y } };
                onSelectArea(area, additive);
                return;
            }
            event.preventDefault();
            const additive = event.shiftKey || event.metaKey || event.ctrlKey;
            pointerFocus.current = true;
            target?.focus();
            pointerFocus.current = false;
            onSelect(line.id, additive);
            if (additive && selectedIds.includes(line.id)) { target?.blur(); return; }
            event.currentTarget.setPointerCapture(event.pointerId);
            const ids = additive || selectedIds.includes(line.id)
                ? [line.id, ...selectedIds.filter((id) => id !== line.id)] : [line.id];
            drag.current = { kind: "guide", pointerId: event.pointerId, line, ids, start, grid, latest: grid };
        }}
        onPointerMove={(event) => {
            if (drag.current) { move(event); return; }
            if (event.pointerType === "touch" || event.buttons !== 0 ||
                event.target instanceof Element && event.target.closest("[data-grid-id], [data-subdivision-axis]")) { clearHover(); return; }
            const point = pointer(event);
            if (point) hoverAt(point);
        }}
        onPointerLeave={clearHover} onPointerUp={(event) => finish(event, true)}
        onPointerCancel={(event) => { clearHover(); finish(event, false); }}
        onLostPointerCapture={() => { clearHover(); drag.current = undefined; setPreview(undefined); }}>
        <defs><clipPath id={clip}><circle cx={size / 2} cy={size / 2} r={radius} /></clipPath></defs>
        {onSelectArea && <circle className="grid-area-hit" cx={size / 2} cy={size / 2} r={radius}
            tabIndex={0} role="button" aria-label="Select grid areas. Arrow keys preview an area; Enter selects it. Shift-click or Shift-Enter adds or removes an area."
            onKeyDown={(event) => {
                const step = event.shiftKey ? 10 : 1;
                const direction = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, number[]>)[event.key];
                if (!direction && event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                event.stopPropagation();
                const anchor = keyboardPoint.current?.grid === grid ? keyboardPoint.current.point
                    : selectedAreas?.at(-1)?.anchor ?? selectedArea?.anchor ?? { x: size / 2, y: size / 2 };
                const point = { x: anchor.x + (direction?.[0] ?? 0), y: anchor.y + (direction?.[1] ?? 0) };
                if (direction) { keyboardPoint.current = { grid, point }; hoverAt(point); return; }
                const additive = event.shiftKey || event.metaKey || event.ctrlKey;
                const area = (!additive ? subdivisionAt(point) : undefined) ?? selectGridArea(size, inset, grid, point);
                if (area) { clearHover(); onSelectArea(area, additive); }
            }} />}
        {parentCells.length > 0 && <g className="grid-area-parent" aria-hidden="true">
            {parentCells.map(({ subdivisionKey, box }) => <rect className="grid-area-parent-cell" key={subdivisionKey} {...box} />)}
        </g>}
        {hover && <g className="grid-area-hover" clipPath={`url(#${clip})`} aria-hidden="true">
            <path d={hover.path} />
        </g>}
        {!!filledAreas.length && <g className="grid-area-selection" clipPath={`url(#${clip})`} aria-hidden="true">
            {filledAreas.map((area) => <path key={area.key ?? area.path} d={area.path} />)}
            {placementArea && <rect x={placementArea.box.x} y={placementArea.box.y}
                width={placementArea.box.width} height={placementArea.box.height} />}
            {cells.map((cell) => <rect className="grid-area-cell" key={`${cell.x},${cell.y}`}
                x={cell.x} y={cell.y} width={cell.width} height={cell.height} />)}
            {perimeter && <path className="grid-area-outline" d={perimeter} />}
        </g>}
        {placementArea && subdivision && cells.length > 0 && (["rows", "columns"] as const).flatMap((axis) => {
            const box = placementArea.box;
            const rows = axis === "rows";
            const offset = rows ? box.y : box.x;
            const extent = rows ? box.height : box.width;
            const label = rows ? "Row divider" : "Column divider";
            const seams = gridSubdivisionSeams(box, subdivision, axis);
            const halfGap = subdivision.gap / 2;
            return seams.map((position, index) => {
                const min = index === 0 ? offset + 1 + halfGap : seams[index - 1] + subdivision.gap + 1;
                const max = index === seams.length - 1 ? offset + extent - 1 - halfGap : seams[index + 1] - subdivision.gap - 1;
                const line = rows ? { x1: box.x, x2: box.x + box.width, y1: position, y2: position }
                    : { x1: position, x2: position, y1: box.y, y2: box.y + box.height };
                return <g key={`${axis}-${index}`} className="grid-subdivision-handle" tabIndex={0} role="slider"
                    data-subdivision-axis={axis} data-subdivision-index={index} aria-orientation={rows ? "vertical" : "horizontal"}
                    aria-label={`${label} ${index + 1}`} aria-valuemin={min - offset} aria-valuemax={max - offset}
                    aria-valuenow={position - offset} aria-valuetext={`${position - offset} px`}
                    data-tooltip={index === seams.length - 1 - index
                        ? rows ? "Drag or use the up and down arrow keys to move this divider." : "Drag or use the left and right arrow keys to move this divider."
                        : "Hold Option while dragging or using the arrow keys to move the opposite divider by the same amount."}
                    onKeyDown={(event) => {
                        if (event.key === "Escape" && drag.current?.kind === "subdivision") {
                            event.preventDefault();
                            event.stopPropagation();
                            const svg = event.currentTarget.ownerSVGElement;
                            const id = drag.current.pointerId;
                            drag.current = undefined;
                            setPreview(undefined);
                            if (svg?.hasPointerCapture(id)) svg.releasePointerCapture(id);
                            return;
                        }
                        if (drag.current) {
                            if (event.key === "Delete" || event.key === "Backspace") event.preventDefault();
                            return;
                        }
                        const backward = event.key === (rows ? "ArrowUp" : "ArrowLeft");
                        const forward = event.key === (rows ? "ArrowDown" : "ArrowRight");
                        const step = event.shiftKey ? 10 : 1;
                        const target = event.key === "Home" ? min : event.key === "End" ? max
                            : backward ? position - step : forward ? position + step : undefined;
                        if (target === undefined) return;
                        event.preventDefault();
                        event.stopPropagation();
                        const next = moveGridSubdivisionSeam(box, subdivision, axis, index, target, event.altKey);
                        onChange(setGridSubdivision(grid, placementArea, next));
                    }}>
                    <line className="grid-subdivision-guide" {...line} vectorEffect="non-scaling-stroke" />
                    <line className="grid-subdivision-hit" {...line} vectorEffect="non-scaling-stroke" />
                </g>;
            });
        })}
        {gridLines(size, inset, preview ?? grid).map((line) => <g key={line.id} data-grid-id={line.id}
            className={selectedIds.includes(line.id) ? "grid-line selected" : "grid-line"}
            tabIndex={0} role="button" aria-pressed={selectedIds.includes(line.id)}
            aria-label={`${line.axis === "rings" ? "Circumference" : line.axis === "rows" ? "Row" : "Column"} ${line.id.split("-").slice(1).join("-")}`}
            aria-keyshortcuts="Escape Delete Backspace ArrowLeft ArrowRight ArrowUp ArrowDown"
            onFocus={() => { if (!pointerFocus.current) onSelect(line.id); }}
            onClick={(event) => { if (event.detail === 0) onSelect(line.id, event.shiftKey || event.metaKey || event.ctrlKey); }}
            onKeyDown={(event) => {
                if (event.key === "Escape") {
                    event.preventDefault();
                    const cancelled = drag.current;
                    drag.current = undefined;
                    setPreview(undefined);
                    const svg = event.currentTarget.ownerSVGElement;
                    if (cancelled && svg?.hasPointerCapture(cancelled.pointerId)) svg.releasePointerCapture(cancelled.pointerId);
                    onSelect(undefined);
                    event.currentTarget.blur();
                    return;
                }
                if (drag.current) {
                    if (event.key === "Delete" || event.key === "Backspace") event.preventDefault();
                    return;
                }
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelect(line.id, event.shiftKey || event.metaKey || event.ctrlKey);
                }
                const direction = line.axis === "rows" ? { ArrowUp: -1, ArrowDown: 1 }
                    : line.axis === "columns" ? { ArrowLeft: -1, ArrowRight: 1 }
                    : { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 };
                const step = direction[event.key as keyof typeof direction];
                if (step && radius > 0) {
                    event.preventDefault();
                    const ids = [line.id, ...selectedIds.filter((id) => id !== line.id)];
                    onChange(moveGridLines(size, inset, grid, ids, step * (event.shiftKey ? 10 : 1) / radius, mirror));
                }
            }}>
            {selectedIds.includes(line.id) && !grid.gapMirrors?.[line.id] && line.bandPath &&
                <path className="grid-line-band" d={line.bandPath} fillRule="evenodd" />}
            <path className="grid-line-visible" d={line.path} />
            <path className="grid-line-hit" d={line.path} />
        </g>)}
    </svg>
        {wheelError?.grid === grid && wheelError.area === selectedArea &&
            <p className="watch-status grid-subdivision-error" role="alert">{wheelError.message}</p>}
    </>;
}
