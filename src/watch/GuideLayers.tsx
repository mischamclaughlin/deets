import type { guidePosition } from "./grid-details.ts";

const guideIcon = {
    rows: "M3 12h18",
    columns: "M12 3v18",
    rings: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Z",
};

export function GuideLayers({ guides, selectedIds, onSelect, open, onToggle }: {
    guides: ReturnType<typeof guidePosition>[];
    selectedIds: string[];
    open: boolean;
    onToggle: (open: boolean) => void;
    onSelect: (id: string, additive: boolean) => void;
}) {
    return <details className="inspector-group layer-list-group guide-layers" open={open} onToggle={(event) => onToggle(event.currentTarget.open)}>
        <summary>Guides <span className="element-count">{guides.length}</span></summary>
        {guides.length ? <ul className="element-list">
            {guides.map(({ id, axis, label, coordinate }, index) => <li key={id}>
                <button type="button" className="element-choice" aria-pressed={selectedIds.includes(id)}
                    onClick={(event) => onSelect(id, event.shiftKey)}>
                    <span className="element-symbol" aria-hidden="true">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                            strokeWidth="1.6" strokeLinecap="round" focusable="false"><path d={guideIcon[axis]} /></svg>
                    </span>
                    <span className="element-name">{label.charAt(0).toUpperCase() + label.slice(1)} {index + 1}</span>
                    <span className="element-format">{axis === "columns" ? "X" : axis === "rows" ? "Y" : "Radius"} {Number(coordinate.toFixed(2))} px</span>
                </button>
            </li>)}
        </ul> : <p className="layers-caption">No guides yet.</p>}
    </details>;
}
