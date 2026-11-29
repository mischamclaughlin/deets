import { useRef, useState } from "react";
import "./SidebarViewFilter.css";

export function SidebarViewFilter<T extends string>({ id, label, views, active, onChange }: {
    id: string;
    label: string;
    views: readonly { value: T; text: string; tooltip?: string }[];
    active: T;
    onChange: (value: T) => void;
}) {
    const trigger = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const menuId = `${id}-filter-menu`;
    const current = views.find((view) => view.value === active)?.text;
    return <>
        <button ref={trigger} id={`${id}-filter`} type="button" className="sidebar-filter-button"
            popoverTarget={menuId} aria-haspopup="menu" aria-expanded={open}
            aria-label={`${label} filter: ${current}`} data-filtered={active.toLowerCase() !== "all"}
            data-tooltip={`Filter ${label.toLowerCase()} · ${current}`}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 5h18l-7 8v5l-4 2v-7z" />
            </svg>
        </button>
        <div id={menuId} popover="auto" role="menu" aria-label={`Filter ${label.toLowerCase()}`} className="sidebar-filter-menu"
            onBeforeToggle={(event) => {
                const bounds = trigger.current?.getBoundingClientRect();
                if (!bounds || event.newState !== "open") return;
                const menu = event.currentTarget;
                menu.style.setProperty("--filter-x", `${Math.max(4, Math.min(bounds.right - 158, window.innerWidth - 162))}px`);
                const roomBelow = window.innerHeight - bounds.bottom;
                menu.style.setProperty("--filter-top", roomBelow >= views.length * 28 + 16 ? `${bounds.bottom + 4}px` : "auto");
                menu.style.setProperty("--filter-bottom", roomBelow >= views.length * 28 + 16 ? "auto" : `${window.innerHeight - bounds.top + 4}px`);
            }}
            onToggle={(event) => {
                const shown = event.newState === "open";
                setOpen(shown);
                if (shown) event.currentTarget.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
            }}
            onKeyDown={(event) => {
                const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
                const currentIndex = items.findIndex((item) => item === document.activeElement);
                let next: number;
                switch (event.key) {
                    case "ArrowUp": next = (currentIndex + items.length - 1) % items.length; break;
                    case "ArrowDown": next = (currentIndex + 1) % items.length; break;
                    case "Home": next = 0; break;
                    case "End": next = items.length - 1; break;
                    case "Escape":
                        event.preventDefault();
                        event.stopPropagation();
                        event.currentTarget.hidePopover();
                        trigger.current?.focus({ preventScroll: true });
                        return;
                    case "Tab": event.currentTarget.hidePopover(); return;
                    default: return;
                }
                event.preventDefault();
                items[next]?.focus();
            }}>
            {views.map(({ value, text, tooltip }) => <button key={value} id={`${id}-view-${value.toLowerCase()}`} type="button"
                role="menuitemradio" aria-checked={active === value} tabIndex={-1} data-tooltip={tooltip}
                onClick={() => {
                    onChange(value);
                    document.getElementById(menuId)?.hidePopover();
                    trigger.current?.focus({ preventScroll: true });
                }}>{text}</button>)}
        </div>
    </>;
}
