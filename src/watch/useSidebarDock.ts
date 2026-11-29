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
    clientX: number;
    clientY: number;
    frame?: number;
    preview?: ReturnType<typeof createPaneDragPreview>;
    slot?: HTMLDivElement;
    position?: PanePosition;
    midpoints?: Partial<Record<SidebarPane, number>>;
}

function disposeDrag(active?: Drag) {
    if (active?.frame !== undefined) cancelAnimationFrame(active.frame);
    active?.preview?.dispose();
    active?.slot?.remove();
}

export function useSidebarDock() {
    const left = useRef<HTMLDivElement>(null);
    const right = useRef<HTMLDivElement>(null);
    const attachLeft = useCallback((node: HTMLDivElement | null) => { left.current = node; }, []);
    const attachRight = useCallback((node: HTMLDivElement | null) => { right.current = node; }, []);
    const [layout, setLayout] = useState(readLayout);
    const [heights, setHeights] = useState({ left: 0, right: 0 });
    const [message, setMessage] = useState("");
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

    function destination(clientX: number, clientY: number, active: Drag): PanePosition | undefined {
        const dock = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-sidebar-side]");
        const side = dock?.dataset.sidebarSide;
        if (!dock || (side !== "left" && side !== "right")) return;
        const slotBounds = active.slot?.parentElement === dock ? active.slot.getBoundingClientRect() : undefined;
        if (slotBounds && clientY >= slotBounds.top && clientY <= slotBounds.bottom) return active.position;
        const y = clientY - dock.getBoundingClientRect().top + dock.scrollTop;
        const siblings = layout[side].filter((item) => item !== active.pane);
        const index = siblings.findIndex((item) => y < (active.midpoints?.[item] ?? Infinity));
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
        const slot = active.slot;
        if (!slot) return;
        const next = destination(active.clientX, active.clientY, active);
        if (active.position?.side === next?.side && active.position?.index === next?.index) return;
        active.position = next;
        if (!next) {
            slot.remove();
            return;
        }
        const dock = next.side === "left" ? left.current : right.current;
        if (!dock) return;
        const siblings = layout[next.side].filter((pane) => pane !== active.pane);
        const before = siblings[next.index];
        const previous = siblings.at(-1);
        dock.insertBefore(slot, before ? mounts[before] : previous ? mounts[previous].nextSibling : null);
    }

    function startDrag(active: Drag, header: HTMLElement) {
        active.preview = createPaneDragPreview(header, active.x, active.y);
        const slot = document.createElement("div");
        slot.className = "sidebar-dock-slot";
        slot.setAttribute("aria-hidden", "true");
        slot.style.height = `${active.preview.height}px`;
        active.slot = slot;
        // Cache the undisturbed midpoints so opening a slot cannot change its own target.
        active.midpoints = Object.fromEntries(paneIds.map((pane) => {
            const node = mounts[pane];
            const bounds = node.getBoundingClientRect();
            const dock = node.parentElement!;
            return [pane, bounds.top - dock.getBoundingClientRect().top + dock.scrollTop + bounds.height / 2];
        }));
        active.frame = requestAnimationFrame(() => scrollDuringDrag(active));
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
    }

    function grip(pane: SidebarPane) {
        return {
            onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
                if (event.button !== 0 || !event.isPrimary || drag.current) return;
                drag.current = { pane, pointer: event.pointerId, x: event.clientX, y: event.clientY,
                    clientX: event.clientX, clientY: event.clientY };
                event.currentTarget.setPointerCapture(event.pointerId);
            },
            onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
                const active = drag.current;
                if (active?.pointer !== event.pointerId) return;
                if (!active.preview && Math.hypot(event.clientX - active.x, event.clientY - active.y) < 5) return;
                active.clientX = event.clientX;
                active.clientY = event.clientY;
                if (!active.preview) {
                    const header = event.currentTarget.closest("header");
                    if (!header) return;
                    startDrag(active, header);
                }
                active.preview?.move(event.clientX, event.clientY);
                updateDrop(active);
            },
            onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
                const active = drag.current;
                if (active?.pointer !== event.pointerId) return;
                const next = active.preview ? destination(event.clientX, event.clientY, active) : undefined;
                if (next) move(active.pane, next);
                clearDrag();
            },
            onLostPointerCapture: clearDrag,
            onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
                if (drag.current) {
                    if (event.key !== "Escape") return;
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

    return { layout, mounts, heights, grip, message, attachLeft, attachRight };
}
