import { useId, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { layerSearchTerms } from "./layer-search.ts";
import "./LayersSection.css";

const views = ["All", "Elements", "Grid"] as const;
export type LayersView = typeof views[number];
type LayerCategory = Exclude<LayersView, "All">;
export type CollapsedLayers = Partial<Record<LayerCategory, boolean>>;

const heightPreference = "deets.layers-height";
const defaultHeight = 248;
const minimumHeight = 152;
const inspectorSpace = 130;

function readHeight() {
    try {
        const saved = Number(localStorage.getItem(heightPreference));
        return Number.isFinite(saved) && saved > 0 ? saved : defaultHeight;
    } catch {
        return defaultHeight;
    }
}

export function LayersSection({ view, onViewChange, elements, guides, collapsed, setCollapsed }: {
    view: LayersView;
    onViewChange: (view: LayersView) => void;
    elements: (search: readonly string[]) => ReactNode;
    guides: (search: readonly string[]) => ReactNode;
    collapsed: CollapsedLayers;
    setCollapsed: Dispatch<SetStateAction<CollapsedLayers>>;
}) {
    const id = useId();
    const pane = useRef<HTMLElement>(null);
    const scroll = useRef<HTMLDivElement>(null);
    const searchInput = useRef<HTMLInputElement>(null);
    const drag = useRef<{ pointerId: number; y: number; height: number; requestedHeight: number } | null>(null);
    const [requestedHeight, setRequestedHeight] = useState(readHeight);
    const [availableHeight, setAvailableHeight] = useState(defaultHeight + inspectorSpace);
    const [query, setQuery] = useState("");
    const search = useMemo(() => layerSearchTerms(query), [query]);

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
    }, [view, search]);

    const max = Math.max(minimumHeight, availableHeight - inspectorSpace);
    const clamp = (height: number) => Math.min(max, Math.max(minimumHeight, Math.round(height)));
    const height = clamp(requestedHeight);
    function saveHeight(next: number) {
        try { localStorage.setItem(heightPreference, String(next)); } catch { /* Resizing works without storage. */ }
    }

    const viewIndex = views.indexOf(view);
    function changeQuery(next: string) {
        if (!search.length && layerSearchTerms(next).length) setCollapsed({});
        setQuery(next);
    }

    function toggleGroup(category: LayerCategory) {
        setCollapsed((current) => ({ ...current, [category]: !current[category] }));
    }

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
            <div className="layers-search-bar">
                <div className="layers-search">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                        strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
                        <circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 5 5" />
                    </svg>
                    <input ref={searchInput} type="search" aria-label="Search layers by name or type" placeholder="Search layers"
                        value={query} onChange={(event) => changeQuery(event.currentTarget.value)}
                        onKeyDown={(event) => {
                            if (event.key !== "Escape" || !query) return;
                            event.preventDefault();
                            event.stopPropagation();
                            changeQuery("");
                        }} />
                    {query && <button type="button" aria-label="Clear layer search" onClick={() => {
                        changeQuery("");
                        searchInput.current?.focus();
                    }}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                            strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
                    </button>}
                </div>
            </div>
            <div ref={scroll} className="layers-scroll" role="tabpanel" id={id + "-list"} aria-labelledby={id + "-tab-" + viewIndex}>
                <LayerListGroup label="Elements" hidden={view === "Grid"} collapsed={!!collapsed.Elements}
                    onToggle={() => toggleGroup("Elements")}>{elements(search)}</LayerListGroup>
                <LayerListGroup label="Grid" hidden={view === "Elements"} collapsed={!!collapsed.Grid}
                    onToggle={() => toggleGroup("Grid")}>{guides(search)}</LayerListGroup>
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

function LayerListGroup({ label, hidden, collapsed, onToggle, children }: {
    label: LayerCategory;
    hidden: boolean;
    collapsed: boolean;
    onToggle: () => void;
    children: ReactNode;
}) {
    const content = useId();
    return <div className="layers-group" hidden={hidden}>
        <h3><button type="button" aria-expanded={!collapsed} aria-controls={content} onClick={onToggle}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg>
            {label}
        </button></h3>
        <div id={content} hidden={collapsed}>{children}</div>
    </div>;
}
