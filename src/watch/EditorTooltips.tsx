import { useEffect, useId, useRef, type RefObject } from "react";
import "./EditorTooltips.css";

const selector = "[data-tooltip]";
const hoverDelay = 650;
const focusDelay = 350;
const leaveDelay = 160;
const edge = 8;

function tooltipTarget(target: EventTarget | null) {
    return target instanceof Element ? target.closest(selector) : null;
}

export function EditorTooltips({ editor }: { editor: RefObject<HTMLElement | null> }) {
    const id = useId();
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const root = editor.current;
        if (!root || !ref.current) return;
        const tip = ref.current;

        const listeners = new AbortController();
        const capture = { capture: true, signal: listeners.signal };
        const listen = { signal: listeners.signal };
        let anchor: Element | null = null;
        let showTimer: number | undefined;
        let hideTimer: number | undefined;
        let keyboard = true;
        let pinned = false;
        let pendingFocus = false;

        function scopedTarget(target: EventTarget | null) {
            const element = tooltipTarget(target);
            return element && (element.closest("dialog") ?? root) === root ? element : null;
        }

        function dismiss() {
            window.clearTimeout(showTimer);
            window.clearTimeout(hideTimer);
            const descriptions = anchor?.getAttribute("aria-describedby")?.split(/\s+/);
            if (anchor && descriptions?.includes(id)) {
                const rest = descriptions.filter((entry) => entry !== id).join(" ");
                if (rest) anchor.setAttribute("aria-describedby", rest);
                else anchor.removeAttribute("aria-describedby");
            }
            anchor = null;
            pinned = false;
            pendingFocus = false;
            if (tip.matches(":popover-open")) tip.hidePopover();
            tip.textContent = "";
        }

        function show(target: Element) {
            pendingFocus = false;
            const message = target.getAttribute("data-tooltip")?.trim();
            if (!message || !target.isConnected || !target.getClientRects().length) {
                dismiss();
                return;
            }

            tip.textContent = message;
            if (!tip.matches(":popover-open")) tip.showPopover();
            const trigger = target.getBoundingClientRect();
            const { width, height } = tip.getBoundingClientRect();
            const x = Math.max(edge, Math.min(trigger.left + (trigger.width - width) / 2, window.innerWidth - width - edge));
            const above = trigger.top - height - edge;
            const y = above >= edge ? above : Math.max(edge, Math.min(trigger.bottom + edge, window.innerHeight - height - edge));
            tip.style.left = `${x}px`;
            tip.style.top = `${y}px`;

            if (target.getAttribute("aria-label") !== message) {
                const descriptions = target.getAttribute("aria-describedby")?.split(/\s+/).filter(Boolean) ?? [];
                if (!descriptions.includes(id)) target.setAttribute("aria-describedby", [...descriptions, id].join(" "));
            }
        }

        function schedule(target: Element, fromFocus = false) {
            window.clearTimeout(hideTimer);
            if (target === anchor) return;
            dismiss();
            anchor = target;
            pendingFocus = fromFocus;
            showTimer = window.setTimeout(() => show(target), fromFocus ? focusDelay : hoverDelay);
        }

        function onScroll() {
            // Keyboard navigation can scroll a control into view before its tooltip opens.
            if (!pendingFocus) dismiss();
        }

        function leave() {
            window.clearTimeout(showTimer);
            window.clearTimeout(hideTimer);
            if (tip.matches(":popover-open")) hideTimer = window.setTimeout(dismiss, leaveDelay);
            else dismiss();
        }

        root.addEventListener("pointerover", (event) => {
            if (event.pointerType === "touch" || event.buttons) return;
            if (event.target instanceof Node && tip.contains(event.target)) {
                window.clearTimeout(hideTimer);
                return;
            }
            if (pinned) return;
            const target = scopedTarget(event.target);
            if (target) schedule(target);
        }, capture);
        root.addEventListener("pointerout", (event) => {
            if (!anchor || pinned) return;
            if (tip.contains(event.relatedTarget instanceof Node ? event.relatedTarget : null)
                || tooltipTarget(event.relatedTarget) === anchor) return;
            if (tooltipTarget(event.target) === anchor || tip.contains(event.target instanceof Node ? event.target : null)) leave();
        }, capture);
        root.addEventListener("focusin", (event) => {
            const target = scopedTarget(event.target);
            if (target && keyboard && event.target instanceof Element && event.target.matches(":focus-visible"))
                schedule(target, true);
        }, capture);
        root.addEventListener("focusout", (event) => {
            if (anchor !== null && tooltipTarget(event.target) === anchor) dismiss();
        }, capture);
        root.addEventListener("pointerdown", (event) => {
            keyboard = false;
            if (!pinned || scopedTarget(event.target) !== anchor) dismiss();
        }, capture);
        root.addEventListener("click", (event) => {
            const target = scopedTarget(event.target);
            if (!target?.hasAttribute("data-tooltip-trigger")) return;
            const wasPinned = pinned && anchor === target;
            dismiss();
            if (wasPinned) return;
            anchor = target;
            pinned = true;
            show(target);
        }, capture);
        root.addEventListener("keydown", (event) => {
            keyboard = true;
            const activatesHelp = (event.key === "Enter" || event.key === " ") &&
                scopedTarget(event.target)?.hasAttribute("data-tooltip-trigger");
            if (event.key === "Escape" && anchor?.hasAttribute("data-tooltip-trigger") && tip.matches(":popover-open")) {
                event.preventDefault();
                event.stopPropagation();
                dismiss();
            } else if (event.key !== "Shift" && !activatesHelp) dismiss();
        }, capture);
        root.addEventListener("scroll", onScroll, capture);
        window.addEventListener("scroll", onScroll, listen);
        window.addEventListener("resize", dismiss, listen);
        window.addEventListener("blur", dismiss, listen);
        return () => {
            listeners.abort();
            dismiss();
        };
    }, [editor, id]);

    return <div ref={ref} id={id} className="editor-tooltip" role="tooltip" popover="manual" />;
}
