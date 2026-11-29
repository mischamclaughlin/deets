import type { ComponentProps } from "react";
import { paneNames, type SidebarPane } from "./sidebar-layout.ts";

export function SidebarPaneGrip({ pane, ...events }: { pane: SidebarPane } &
    Pick<ComponentProps<"button">, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onLostPointerCapture" | "onKeyDown">) {
    return <button type="button" className="sidebar-pane-grip" aria-label={`Move ${paneNames[pane]} pane`}
        aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
        data-tooltip="Drag to move the pane. Use Up/Down to reorder or Left/Right to change sidebars." {...events}>
        <svg width="10" height="16" viewBox="0 0 12 18" fill="currentColor" aria-hidden="true">
            {[4, 9, 14].flatMap((y) => [4, 8].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1" />))}
        </svg>
    </button>;
}
