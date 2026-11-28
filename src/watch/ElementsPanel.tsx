import { HelpTooltip } from "./HelpTooltip.tsx";
import { useState } from "react";
import { ElementIcon, LockIcon, type ElementIconKind } from "./ElementIcon.tsx";
import { elementName as elementLabel } from "./element-name.ts";
import { isClockSource, isDateSource, type Scene } from "../../shared/scene.ts";
import { dateModes } from "./date.ts";
import { clockModes } from "./clock.ts";
import { frontToBack, moveLayer, type LayerAction } from "./layers.ts";
import { useLayerChange } from "./useLayerChange.ts";
import { useLayerDrag } from "./useLayerDrag.ts";
import "./ElementsPanel.css";
import { isSelectionLocked, setLayerLocks, type EditorLayout } from "./editor-layout.ts";
import { libraryEntries, sidebarKind } from "./library-catalogue.ts";

const layerTypeLabels: Record<ElementIconKind, string> = {
    time: "Time", date: "Date", divider: "Divider", icon: "Icon",
    graph: "Graph", ring: "Seconds ring", text: "Text", value: "Value", fill: "Area fill",
};

function layerIcon(source: string): ElementIconKind {
    if (source === "customIcon") return "icon";
    if (source === "areaFill") return "fill";
    if (source === "secondsRing") return "ring";
    if (source === "divider") return "divider";
    if (source === "label") return "text";
    if (isClockSource(source)) return "time";
    if (isDateSource(source)) return "date";

    const entry = libraryEntries.find((item) => item.source === source);
    const kind = entry && sidebarKind(entry.source);
    if (kind === "Icons") return "icon";
    if (kind === "Graphs") return "graph";
    return "value";
}

interface Props {
    scene: Scene;
    layout?: EditorLayout;
    onLayoutChange?: (layout: EditorLayout) => void;
    selectedId?: string;
    selectedIds?: string[];
    onSelect: (id: string, additive?: boolean) => void;
    onSceneChange: (scene: Scene) => void;
}

export function ElementsPanel({ scene, layout, onLayoutChange, selectedId, selectedIds, onSelect, onSceneChange }: Props) {
    const { apply, busy, message, error } = useLayerChange(scene, onSceneChange, layout);
    const { list, preview, start } = useLayerDrag(scene, busy, apply);
    const [multiple, setMultiple] = useState(false);
    return (
        <section className="elements-panel" aria-label="Element layers">
            {scene.elements.length > 0 && <div className="layers-caption">
                <label data-tooltip="Shift-click also adds or removes elements from the selection.">
                    <input type="checkbox" checked={multiple} onChange={(event) => setMultiple(event.target.checked)} />Select multiple
                </label>
            </div>}
            {scene.elements.length === 0 && <div className="help-tooltip-label">No elements
                <HelpTooltip label="About adding elements" text="Add an element from the library to get started." />
            </div>}
            <ul ref={list} className="element-list layer-list" aria-label="Elements, front at top" aria-busy={busy}
                data-drag-active={Boolean(preview)}>
                {frontToBack(scene).map((element) => {
                    const label = elementLabel(scene, element.id);
                    const locked = isSelectionLocked([element.id], layout);
                    const group = layout?.groups.find((item) => item.elementIds.includes(element.id));
                    const icon = layerIcon(element.source);
                    const description = group ? `${layerTypeLabels[icon]} layer · Group: ${group.name}` : `${layerTypeLabels[icon]} layer`;
                    return <li key={element.id} className="layer-row" data-selected={(selectedIds?.includes(element.id) ?? selectedId === element.id)}
                        data-layer-id={element.id} data-dragging={preview?.id === element.id}
                        data-settling={preview?.settling} aria-disabled={busy || Boolean(preview?.settling)}
                        style={preview ? { transform: `translateY(${preview.id === element.id ? preview.offset : preview.shifts.get(element.id) ?? 0}px)` } : undefined}
                        onDragStart={(event) => event.preventDefault()}>
                        <button type="button" className="layer-handle" disabled={busy || locked} aria-disabled={busy || locked || Boolean(preview)}
                            aria-label={`Reorder ${label}`} aria-keyshortcuts="ArrowUp ArrowDown Home End"
                            data-tooltip="Drag to reorder, or use arrow keys"
                            onPointerDown={(event) => start(event, element.id)}
                            onKeyDown={(event) => {
                                const action: LayerAction | undefined = ({ ArrowUp: "forward", ArrowDown: "backward", Home: "front", End: "back" } as const)[event.key as "ArrowUp" | "ArrowDown" | "Home" | "End"];
                                if (!action || locked) return;
                                event.preventDefault();
                                if (preview) return;
                                void apply(moveLayer(scene, element.id, action));
                            }}>
                            <svg viewBox="0 0 12 18" aria-hidden="true">{[4, 9, 14].flatMap((y) => [4, 8].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1" />))}</svg>
                        </button>
                        <button type="button" className="element-choice" disabled={busy || Boolean(preview?.settling)} aria-pressed={(selectedIds?.includes(element.id) ?? selectedId === element.id)}
                            aria-description={description} data-tooltip={`${label} · ${description}`}
                            onClick={(event) => onSelect(element.id, multiple || event.shiftKey)}>
                            <span className="element-symbol" aria-hidden="true"><ElementIcon kind={icon} /></span>
                            <span className="element-name">{label}</span>
                            {isClockSource(element.source) && (
                                <span className="element-format">{element.source === "secondsRing" ? "SS · Ring" : clockModes.find((mode) => mode.source === element.source)?.label}</span>
                            )}
                            {isDateSource(element.source) && (
                                <span className="element-format">{dateModes.find((mode) => mode.source === element.source)?.label}</span>
                            )}
                            {element.source === "divider" && (
                                <span className="element-format" data-tooltip="Divider symbol">{element.dividerSymbol ?? ":"}</span>
                            )}
                            {group && <span className="layer-group-name" aria-hidden="true">{group.name}</span>}
                        </button>
                        {onLayoutChange && <button type="button" className="layer-lock" disabled={busy}
                            aria-label={`Lock ${label}`} aria-pressed={locked} data-tooltip={locked ? "Unlock element" : "Lock element"}
                            onClick={() => onLayoutChange(setLayerLocks(layout, [element.id], !locked))}>
                            <LockIcon locked={locked} size={14} />
                        </button>}
                    </li>;
                })}
            </ul>
            {message && <p className={error ? "typography-status" : "layers-announcement"} role={error ? "alert" : "status"}>{message}</p>}
        </section>
    );
}
