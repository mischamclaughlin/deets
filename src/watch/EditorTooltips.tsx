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

export function EditorTooltips({ editor }: { editor: RefObject<HTMLDivElement | null> }) {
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
            if (tip.matches(":popover-open")) tip.hidePopover();
            tip.textContent = "";
        }

        function show(target: Element) {
            const message = target.getAttribute("data-tooltip")?.trim();
            if (!message || !target.isConnected || !target.getClientRects().length) {
                dismiss();
                return;
            }

            tip.textContent = message;
            tip.showPopover();
            const trigger = target.getBoundingClientRect();
            const { width, height } = tip.getBoundingClientRect();
            const x = Math.max(edge, Math.min(trigger.left + (trigger.width - width) / 2, window.innerWidth - width - edge));
            const above = trigger.top - height - edge;
            const y = above >= edge ? above : Math.max(edge, Math.min(trigger.bottom + edge, window.innerHeight - height - edge));
            tip.style.left = `${x}px`;
            tip.style.top = `${y}px`;

            if (target.getAttribute("aria-label") !== message) {
                const description = target.getAttribute("aria-describedby");
                target.setAttribute("aria-describedby", description ? `${description} ${id}` : id);
            }
        }

        function schedule(target: Element, delay: number) {
            window.clearTimeout(hideTimer);
            if (target === anchor) return;
            dismiss();
            anchor = target;
            showTimer = window.setTimeout(() => show(target), delay);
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
            const target = tooltipTarget(event.target);
            if (target) schedule(target, hoverDelay);
        }, capture);
        root.addEventListener("pointerout", (event) => {
            if (!anchor) return;
            if (tip.contains(event.relatedTarget instanceof Node ? event.relatedTarget : null)
                || tooltipTarget(event.relatedTarget) === anchor) return;
            if (tooltipTarget(event.target) === anchor || tip.contains(event.target instanceof Node ? event.target : null)) leave();
        }, capture);
        root.addEventListener("focusin", (event) => {
            const target = tooltipTarget(event.target);
            if (keyboard && target?.matches(":focus-visible")) schedule(target, focusDelay);
        }, capture);
        root.addEventListener("focusout", (event) => {
            if (anchor !== null && tooltipTarget(event.target) === anchor) dismiss();
        }, capture);
        root.addEventListener("pointerdown", () => {
            keyboard = false;
            dismiss();
        }, capture);
        root.addEventListener("keydown", (event) => {
            keyboard = true;
            if (event.key !== "Shift") dismiss();
        }, capture);
        root.addEventListener("scroll", dismiss, capture);
        window.addEventListener("scroll", dismiss, listen);
        window.addEventListener("resize", dismiss, listen);
        window.addEventListener("blur", dismiss, listen);
        return () => {
            listeners.abort();
            dismiss();
        };
    }, [editor, id]);

    return <div ref={ref} id={id} className="editor-tooltip" role="tooltip" popover="manual" />;
}
