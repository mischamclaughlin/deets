import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { moveSidebarPane, paneNames, panePosition, parseSidebarLayout, sidebarSides,
    type PanePosition, type SidebarPane } from "./sidebar-layout.ts";
import { createPaneDragPreview } from "./sidebar-drag-preview.ts";
import "./SidebarDock.css";

const preference = "deets.sidebar-layout";
const paneIds = Object.keys(paneNames) as SidebarPane[];

function readLayout() {
    try { return parseSidebarLayout(JSON.parse(localStorage.getItem(preference) ?? "null")); }
    catch { return parseSidebarLayout(null); }
}

interface Drag {
    pane: SidebarPane;
    pointer: number;
    x: number;
    y: number;
    started: boolean;
    clientX: number;
    clientY: number;
    frame?: number;
    preview?: ReturnType<typeof createPaneDragPreview>;
}

function disposeDrag(active?: Drag) {
    if (active?.frame !== undefined) cancelAnimationFrame(active.frame);
    active?.preview?.dispose();
}

export function useSidebarDock() {
    const left = useRef<HTMLDivElement>(null);
    const right = useRef<HTMLDivElement>(null);
    const attachLeft = useCallback((node: HTMLDivElement | null) => { left.current = node; }, []);
    const attachRight = useCallback((node: HTMLDivElement | null) => { right.current = node; }, []);
    const [layout, setLayout] = useState(readLayout);
    const [heights, setHeights] = useState({ left: 0, right: 0 });
    const [message, setMessage] = useState("");
    const [drop, setDrop] = useState<PanePosition & { pane: SidebarPane }>();
    const drag = useRef<Drag | undefined>(undefined);
    const [mounts] = useState(() => Object.fromEntries(paneIds.map((pane) => {
        const element = document.createElement("div");
        element.className = "sidebar-dock-pane";
        element.dataset.sidebarPane = pane;
        return [pane, element];
    })) as Record<SidebarPane, HTMLDivElement>);

    // Moving the portal host preserves the pane's live controls, scroll and pending edits.
    useLayoutEffect(() => {
        const focused = document.activeElement;
        for (const side of sidebarSides) {
            const dock = side === "left" ? left.current : right.current;
            if (!dock) continue;
            layout[side].forEach((pane, index) => {
                if (dock.children[index] !== mounts[pane]) dock.insertBefore(mounts[pane], dock.children[index] ?? null);
            });
        }
        if (focused instanceof HTMLElement && focused !== document.activeElement &&
            paneIds.some((pane) => mounts[pane].contains(focused))) focused.focus({ preventScroll: true });
    }, [layout, mounts]);

    useLayoutEffect(() => {
        const observer = new ResizeObserver(() => {
            const next = { left: left.current?.clientHeight ?? 0, right: right.current?.clientHeight ?? 0 };
            setHeights((current) => current.left === next.left && current.right === next.right ? current : next);
        });
        if (left.current) observer.observe(left.current);
        if (right.current) observer.observe(right.current);
        return () => observer.disconnect();
    }, []);

    useEffect(() => () => disposeDrag(drag.current), []);

    useEffect(() => {
        try { localStorage.setItem(preference, JSON.stringify(layout)); } catch { /* Moving panes still works without storage. */ }
    }, [layout]);

    function destination(clientX: number, clientY: number, pane: SidebarPane): PanePosition | undefined {
        const dock = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-sidebar-side]");
        const side = dock?.dataset.sidebarSide;
        if (side !== "left" && side !== "right") return;
        const siblings = layout[side].filter((item) => item !== pane);
        const index = siblings.findIndex((item) => {
            const bounds = mounts[item].getBoundingClientRect();
            return clientY < bounds.top + bounds.height / 2;
        });
        return { side, index: index < 0 ? siblings.length : index };
    }

    function move(pane: SidebarPane, position: PanePosition) {
        const next = moveSidebarPane(layout, pane, position);
        if (next === layout) return;
        setLayout(next);
        const { side, index } = panePosition(next, pane);
        setMessage(`${paneNames[pane]} moved to the ${side} sidebar, position ${index + 1} of ${next[side].length}.`);
    }

    function updateDrop(active: Drag) {
        const next = destination(active.clientX, active.clientY, active.pane);
        setDrop((current) => current?.side === next?.side && current?.index === next?.index
            ? current : next && { ...next, pane: active.pane });
    }

    function scrollDuringDrag(active: Drag) {
        const dock = document.elementFromPoint(active.clientX, active.clientY)?.closest<HTMLElement>("[data-sidebar-side]");
        if (dock) {
            const bounds = dock.getBoundingClientRect();
            const edge = Math.min(36, bounds.height / 3);
            if (active.clientY < bounds.top + edge) dock.scrollTop -= 9;
            else if (active.clientY > bounds.bottom - edge) dock.scrollTop += 9;
        }
        if (active.clientY < 32) window.scrollBy(0, -12);
        else if (active.clientY > window.innerHeight - 32) window.scrollBy(0, 12);
        updateDrop(active);
        active.frame = requestAnimationFrame(() => scrollDuringDrag(active));
    }

    function clearDrag() {
        disposeDrag(drag.current);
        drag.current = undefined;
        setDrop(undefined);
    }

    function grip(pane: SidebarPane) {
        return {
            onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
                if (event.button !== 0 || !event.isPrimary || drag.current) return;
                drag.current = { pane, pointer: event.pointerId, x: event.clientX, y: event.clientY, started: false,
                    clientX: event.clientX, clientY: event.clientY };
                event.currentTarget.setPointerCapture(event.pointerId);
            },
            onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
                const active = drag.current;
                if (active?.pointer !== event.pointerId) return;
                if (!active.started && Math.hypot(event.clientX - active.x, event.clientY - active.y) < 5) return;
                active.clientX = event.clientX;
                active.clientY = event.clientY;
                if (!active.started) {
                    active.started = true;
                    active.preview = createPaneDragPreview(mounts[pane], active.x, active.y);
                    active.frame = requestAnimationFrame(() => scrollDuringDrag(active));
                }
                active.preview?.move(event.clientX, event.clientY);
                updateDrop(active);
            },
            onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
                const active = drag.current;
                if (active?.pointer !== event.pointerId) return;
                const next = active.started ? destination(event.clientX, event.clientY, active.pane) : undefined;
                if (next) move(active.pane, next);
                clearDrag();
            },
            onLostPointerCapture: clearDrag,
            onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
                if (event.key === "Escape" && drag.current) {
                    event.stopPropagation();
                    event.preventDefault();
                    const { pointer } = drag.current;
                    clearDrag();
                    if (event.currentTarget.hasPointerCapture(pointer)) event.currentTarget.releasePointerCapture(pointer);
                    return;
                }
                const { side, index } = panePosition(layout, pane);
                switch (event.key) {
                    case "ArrowLeft": move(pane, { side: "left", index }); break;
                    case "ArrowRight": move(pane, { side: "right", index }); break;
                    case "ArrowUp": move(pane, { side, index: index - 1 }); break;
                    case "ArrowDown": move(pane, { side, index: index + 1 }); break;
                    default: return;
                }
                event.preventDefault();
            },
        };
    }

    // The line is relative to the current dock children, before committing the move.
    const destinationPanes = drop && layout[drop.side].filter((pane) => pane !== drop.pane);
    const before = drop && destinationPanes?.[drop.index];
    const after = !before && destinationPanes?.at(-1);
    useLayoutEffect(() => {
        if (before) mounts[before].dataset.dropBefore = "true";
        if (after) mounts[after].dataset.dropAfter = "true";
        return () => {
            if (before) delete mounts[before].dataset.dropBefore;
            if (after) delete mounts[after].dataset.dropAfter;
        };
    }, [before, after, mounts]);

    return { layout, mounts, heights, grip, message, attachLeft, attachRight, dropEnd: drop && !destinationPanes?.length ? drop.side : undefined };
}
