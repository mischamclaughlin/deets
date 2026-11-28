import { useState, type ComponentProps, type ReactNode } from "react";

export type DisclosureState = Pick<ComponentProps<"details">, "open" | "onToggle">;

export function SettingsGroup({ title, children, meta, tooltip, contentClassName, busy, open, onToggle }: DisclosureState & {
    title: string;
    children: ReactNode;
    meta?: string;
    tooltip?: string;
    contentClassName?: string;
    busy?: boolean;
}) {
    const [expanded, setExpanded] = useState(true);
    return <details className="document-group" open={open ?? expanded} aria-busy={busy}
        onToggle={(event) => {
            if (open === undefined) setExpanded(event.currentTarget.open);
            onToggle?.(event);
        }}>
        <summary className="sidebar-disclosure" data-tooltip={tooltip}>{title}{meta && <span className="document-group-meta">{meta}</span>}</summary>
        <div className={contentClassName ? `document-group-content ${contentClassName}` : "document-group-content"}>{children}</div>
    </details>;
}
