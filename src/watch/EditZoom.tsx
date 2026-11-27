import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { SliderValue } from "./SliderValue.tsx";
import "./EditZoom.css";

const minZoom = 100;
const maxZoom = 400;

export function EditZoomControl({ value, pan, onChange, onPan }: {
    value: number; pan: boolean; onChange: (value: number) => void; onPan: (pan: boolean) => void;
}) {
    return <div className="edit-zoom-control" role="group" aria-label="Canvas zoom">
        <input type="range" aria-label="Zoom" min={minZoom} max={maxZoom} value={value}
            onChange={(event) => onChange(event.currentTarget.valueAsNumber)} />
        <SliderValue label="Zoom" unit="%" min={minZoom} max={maxZoom} value={value} onChange={onChange} />
        <button type="button" className="workspace-snap" onClick={() => onChange(minZoom)} disabled={value === minZoom}>Fit</button>
        {value > minZoom && <button type="button" className="workspace-snap" aria-pressed={pan}
            data-tooltip="Drag to pan the zoomed canvas" onClick={() => onPan(!pan)}>Pan</button>}
    </div>;
}

export function EditZoomStage({ value, preview, pan, selectedLabel, children }: {
    value: number; preview: boolean; pan: boolean; selectedLabel?: string; children: ReactNode;
}) {
    const viewport = useRef<HTMLDivElement>(null);
    const centre = useRef({ x: .5, y: .5 });
    const drag = useRef<{ id: number; x: number; y: number }>(null);
    const zoomed = !preview && value > minZoom;
    useLayoutEffect(() => {
        const view = viewport.current;
        if (value === minZoom) centre.current = { x: .5, y: .5 };
        if (!view || !zoomed) return;
        view.scrollTo(centre.current.x * view.scrollWidth - view.clientWidth / 2,
            centre.current.y * view.scrollHeight - view.clientHeight / 2);
    }, [value, zoomed]);
    return <div ref={viewport} className="edit-zoom-viewport" data-zoomed={zoomed}
        role={zoomed ? "region" : undefined}
        aria-label={zoomed ? ["Scrollable zoomed canvas", selectedLabel && `${selectedLabel} selected`].filter(Boolean).join(", ") : undefined}
        tabIndex={zoomed ? 0 : undefined}
        onScroll={(event) => {
            if (!zoomed) return;
            const view = event.currentTarget;
            centre.current = {
                x: (view.scrollLeft + view.clientWidth / 2) / view.scrollWidth,
                y: (view.scrollTop + view.clientHeight / 2) / view.scrollHeight,
            };
        }}>
        <div className="edit-zoom-content" style={{ "--edit-zoom": value / 100 } as CSSProperties}>
            <div className="edit-zoom-artwork" inert={zoomed && pan}>{children}</div>
            {zoomed && pan && <div className="edit-zoom-pan" aria-hidden="true"
                onPointerDown={(event) => {
                    if (event.button !== 0 || !event.isPrimary) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
                }}
                onPointerMove={(event) => {
                    const previous = drag.current;
                    if (!previous || previous.id !== event.pointerId || !viewport.current) return;
                    viewport.current.scrollBy(previous.x - event.clientX, previous.y - event.clientY);
                    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
                }}
                onLostPointerCapture={() => { drag.current = null; }} />}
        </div>
    </div>;
}
