import type { guidePosition } from "./grid-details.ts";

const guideIcon = {
    rows: "M3 12h18",
    columns: "M12 3v18",
    rings: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Z",
};
const curvedGuideIcon = {
    rows: "M3 15Q12 3 21 15",
    columns: "M9 3Q21 12 9 21",
    rings: guideIcon.rings,
};

export function GuideLayers({ guides, selectedIds, onSelect }: {
    guides: ReturnType<typeof guidePosition>[];
    selectedIds: string[];
    onSelect: (id: string, additive: boolean) => void;
}) {
    if (!guides.length) return <p className="layers-caption">No grid guides.</p>;

    return <ul className="element-list layer-list" aria-label="Grid guides">
        {guides.map(({ id, axis, curved, label, coordinate }, index) => {
            const selected = selectedIds.includes(id);
            return <li key={id} className="layer-row guide-layer-row" data-selected={selected}>
                <button type="button" className="element-choice" aria-pressed={selected}
                    onClick={(event) => onSelect(id, event.shiftKey)}>
                    <span className="element-symbol" aria-hidden="true">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                            strokeWidth="1.6" strokeLinecap="round" focusable="false">
                            <path d={(curved ? curvedGuideIcon : guideIcon)[axis]} />
                        </svg>
                    </span>
                    <span className="element-name">{label.charAt(0).toUpperCase() + label.slice(1)} {index + 1}</span>
                    <span className="element-format">{axis === "columns" ? "X" : axis === "rows" ? "Y" : "Radius"} {Number(coordinate.toFixed(2))} px</span>
                </button>
            </li>;
        })}
    </ul>;
}
