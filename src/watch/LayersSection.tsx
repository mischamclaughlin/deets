import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import "./LayersSection.css";

const views = ["All", "Elements", "Grid"] as const;
export type LayersView = typeof views[number];

const heightPreference = "deets.layers-height";
const defaultHeight = 248;
const minimumHeight = 120;
const inspectorSpace = 130;

function readHeight() {
    try {
        const saved = Number(localStorage.getItem(heightPreference));
        return Number.isFinite(saved) && saved >= minimumHeight ? saved : defaultHeight;
    } catch {
        return defaultHeight;
    }
}

export function LayersSection({ view, onViewChange, elements, guides, elementCount, guideCount }: {
    view: LayersView;
    onViewChange: (view: LayersView) => void;
    elements: ReactNode;
    guides: ReactNode;
    elementCount: number;
    guideCount: number;
}) {
    const id = useId();
    const pane = useRef<HTMLElement>(null);
    const scroll = useRef<HTMLDivElement>(null);
    const drag = useRef<{ pointerId: number; y: number; height: number; requestedHeight: number } | null>(null);
    const [requestedHeight, setRequestedHeight] = useState(readHeight);
    const [availableHeight, setAvailableHeight] = useState(defaultHeight + inspectorSpace);

    useLayoutEffect(() => {
        const sidebar = pane.current?.closest<HTMLElement>(".element-sidebar");
        if (!sidebar) return;
        const measure = () => {
            if (sidebar.clientHeight > 0) setAvailableHeight(sidebar.clientHeight);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(sidebar);
        return () => observer.disconnect();
    }, []);

    useLayoutEffect(() => {
        if (scroll.current) scroll.current.scrollTop = 0;
    }, [view]);

    const max = Math.max(minimumHeight, availableHeight - inspectorSpace);
    const clamp = (height: number) => Math.min(max, Math.max(minimumHeight, Math.round(height)));
    const height = clamp(requestedHeight);
    function saveHeight(next: number) {
        try { localStorage.setItem(heightPreference, String(next)); } catch { /* Resizing works without storage. */ }
    }

    const viewIndex = views.indexOf(view);
    const showCategories = view === "All" && elementCount > 0 && guideCount > 0;

    return <>
        <section className="layers-pane" ref={pane} id={id + "-layers"} aria-labelledby={id + "-title"} style={{ height }}>
            <header className="layers-pane-header">
                <h2 id={id + "-title"}>Layers</h2>
                <div className="layers-tabs" role="tablist" aria-label="Layer filters"
                    onKeyDown={(event) => {
                        let next: number;
                        switch (event.key) {
                            case "ArrowLeft": next = (viewIndex + views.length - 1) % views.length; break;
                            case "ArrowRight": next = (viewIndex + 1) % views.length; break;
                            case "Home": next = 0; break;
                            case "End": next = views.length - 1; break;
                            default: return;
                        }
                        event.preventDefault();
                        onViewChange(views[next]);
                        event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
                    }}>
                    {views.map((name, index) => <button key={name} type="button" role="tab"
                        id={id + "-tab-" + index} aria-controls={id + "-list"}
                        aria-selected={view === name} tabIndex={view === name ? 0 : -1}
                        onClick={() => onViewChange(name)}>{name}</button>)}
                </div>
            </header>
            <div ref={scroll} className="layers-scroll" role="tabpanel" id={id + "-list"} aria-labelledby={id + "-tab-" + viewIndex}>
                <div hidden={view === "Grid" || (view === "All" && !elementCount)}>
                    {showCategories && <h3>Elements</h3>}
                    {elements}
                </div>
                <div hidden={view === "Elements" || (view === "All" && !guideCount)}>
                    {showCategories && <h3>Grid</h3>}
                    {guides}
                </div>
                {view === "All" && !elementCount && !guideCount && <p className="layers-empty">No layers</p>}
            </div>
        </section>
        <div className="layers-divider" role="separator" aria-label="Resize Layers section" aria-orientation="horizontal"
            aria-controls={id + "-layers"} aria-valuemin={minimumHeight} aria-valuemax={max} aria-valuenow={height}
            aria-valuetext={height + " pixels"} tabIndex={0}
            onPointerDown={(event) => {
                if (!event.isPrimary || event.button !== 0 || drag.current) return;
                event.currentTarget.focus({ preventScroll: true });
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { pointerId: event.pointerId, y: event.clientY, height, requestedHeight };
            }}
            onPointerMove={(event) => {
                const start = drag.current;
                if (start?.pointerId === event.pointerId) setRequestedHeight(clamp(start.height + event.clientY - start.y));
            }}
            onPointerUp={(event) => {
                const start = drag.current;
                if (start?.pointerId !== event.pointerId) return;
                drag.current = null;
                if (event.clientY === start.y) {
                    setRequestedHeight(start.requestedHeight);
                    return;
                }
                const next = clamp(start.height + event.clientY - start.y);
                setRequestedHeight(next);
                saveHeight(next);
            }}
            onLostPointerCapture={(event) => {
                const start = drag.current;
                if (start?.pointerId !== event.pointerId) return;
                drag.current = null;
                setRequestedHeight(start.requestedHeight);
            }}
            onKeyDown={(event) => {
                const start = drag.current;
                if (start && event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    event.currentTarget.releasePointerCapture(start.pointerId);
                    return;
                }
                let next: number;
                switch (event.key) {
                    case "ArrowUp": next = clamp(height - 16); break;
                    case "ArrowDown": next = clamp(height + 16); break;
                    case "Home": next = minimumHeight; break;
                    case "End": next = max; break;
                    default: return;
                }
                event.preventDefault();
                if (start) return;
                setRequestedHeight(next);
                saveHeight(next);
            }} />
    </>;
}
