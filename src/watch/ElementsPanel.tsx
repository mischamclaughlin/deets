import { HelpTooltip } from "./HelpTooltip.tsx";
import { useState } from "react";
import { ElementIcon, LockIcon, type ElementIconKind } from "./ElementIcon.tsx";
import { elementName as elementLabel } from "./element-name.ts";
import { isClockSource, isDateSource, type Scene } from "../../shared/scene.ts";
import { dateModes } from "./date.ts";
import { clockModes } from "./clock.ts";
import { frontToBack, placeLayer } from "./layers.ts";
import { matchesLayerSearch } from "./layer-search.ts";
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
    search: readonly string[];
    scene: Scene;
    layout?: EditorLayout;
    onLayoutChange?: (layout: EditorLayout) => void;
    selectedId?: string;
    selectedIds?: string[];
    onSelect: (id: string, additive?: boolean) => void;
    onSelectGroup: (ids: string[]) => void;
    onSceneChange: (scene: Scene) => void;
}

export function ElementsPanel({ search, scene, layout, onLayoutChange, selectedId, selectedIds, onSelect, onSelectGroup, onSceneChange }: Props) {
    const { apply, busy, message, error } = useLayerChange(scene, onSceneChange, layout);
    const { list, preview, start } = useLayerDrag(scene, busy, apply, search);
    const [multiple, setMultiple] = useState(false);
    const rows = frontToBack(scene).flatMap((element) => {
        const name = elementLabel(scene, element.id);
        const group = layout?.groups.find((item) => item.elementIds.includes(element.id));
        const icon = layerIcon(element.source);
        const type = layerTypeLabels[icon];
        const format = element.source === "secondsRing" ? "SS · Ring"
            : clockModes.find((mode) => mode.source === element.source)?.label
                ?? dateModes.find((mode) => mode.source === element.source)?.label
                ?? (element.source === "divider" ? element.dividerSymbol ?? ":" : undefined);
        return matchesLayerSearch(search, name, type, format, element.text, group?.name, icon === "value" ? "Data" : undefined)
            ? [{ element, name, group, icon, type, format }] : [];
    });
    return (
        <section className="elements-panel" aria-label="Element layers">
            {rows.length > 0 && <div className="layers-caption">
                <label data-tooltip="Shift-click also adds or removes elements from the selection.">
                    <input type="checkbox" checked={multiple} onChange={(event) => setMultiple(event.target.checked)} />Select multiple
                </label>
            </div>}
            {scene.elements.length === 0 && <div className="help-tooltip-label">No elements
                <HelpTooltip label="About adding elements" text="Add an element from the library to get started." />
            </div>}
            {scene.elements.length > 0 && rows.length === 0 && <p className="layers-empty" role="status">No matching elements</p>}
            <ul ref={list} className="element-list layer-list" aria-label="Elements, front at top" aria-busy={busy}
                data-drag-active={Boolean(preview)}>
                {rows.map(({ element, name, group, icon, type, format }, index) => {
                    const locked = isSelectionLocked([element.id], layout);
                    const description = group ? `${type} layer · Group: ${group.name}` : `${type} layer`;
                    return <li key={element.id} className="layer-row" data-selected={(selectedIds?.includes(element.id) ?? selectedId === element.id)}
                        data-layer-id={element.id} data-dragging={preview?.id === element.id}
                        data-settling={preview?.settling} aria-disabled={busy || Boolean(preview?.settling)}
                        style={preview ? { transform: `translateY(${preview.id === element.id ? preview.offset : preview.shifts.get(element.id) ?? 0}px)` } : undefined}
                        onDragStart={(event) => event.preventDefault()}>
                        <button type="button" className="layer-handle" disabled={busy || locked} aria-disabled={busy || locked || Boolean(preview)}
                            aria-label={`Reorder ${name}`} aria-keyshortcuts="ArrowUp ArrowDown Home End"
                            data-tooltip="Drag to reorder, or use arrow keys"
                            onPointerDown={(event) => start(event, element.id)}
                            onKeyDown={(event) => {
                                let destination: number;
                                switch (event.key) {
                                    case "ArrowUp": destination = index - 1; break;
                                    case "ArrowDown": destination = index + 1; break;
                                    case "Home": destination = 0; break;
                                    case "End": destination = rows.length - 1; break;
                                    default: return;
                                }
                                event.preventDefault();
                                const target = rows[destination];
                                if (!locked && !preview && target) {
                                    void apply(placeLayer(scene, element.id, target.element.id, destination < index ? "before" : "after"));
                                }
                            }}>
                            <svg viewBox="0 0 12 18" aria-hidden="true">{[4, 9, 14].flatMap((y) => [4, 8].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1" />))}</svg>
                        </button>
                        <button type="button" className="element-choice" disabled={busy || Boolean(preview?.settling)} aria-pressed={(selectedIds?.includes(element.id) ?? selectedId === element.id)}
                            aria-description={description} data-tooltip={`${name} · ${description}`}
                            onClick={(event) => onSelect(element.id, multiple || event.shiftKey)}>
                            <span className="element-symbol" aria-hidden="true"><ElementIcon kind={icon} /></span>
                            <span className="element-name">{name}</span>
                            {format && <span className="element-format">{format}</span>}
                        </button>
                        {group && <button type="button" className="layer-group-name" disabled={busy || Boolean(preview)}
                            aria-label={`Select group ${group.name}`} data-tooltip={`Select group · ${group.name} · ${group.elementIds.length} members`}
                            onClick={() => onSelectGroup(group.elementIds)}>{group.name}</button>}
                        {onLayoutChange && <button type="button" className="layer-lock" disabled={busy}
                            aria-label={`Lock ${name}`} aria-pressed={locked} data-tooltip={locked ? "Unlock element" : "Lock element"}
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
