import { useId, useState, type ReactNode } from "react";

export function SidebarViewSection({ title, showHeading, hidden, initiallyOpen = true, expanded, onToggle, tooltip, children }: {
    title: string;
    showHeading: boolean;
    hidden: boolean;
    initiallyOpen?: boolean;
    expanded?: boolean;
    onToggle?: () => void;
    tooltip?: string;
    children: ReactNode;
}) {
    const content = useId();
    const [open, setOpen] = useState(initiallyOpen);
    const visible = expanded ?? open;
    return <div className="sidebar-view-section" hidden={hidden}>
        {showHeading && <h3><button type="button" className="sidebar-disclosure" aria-expanded={visible} aria-controls={content}
            data-tooltip={tooltip} onClick={onToggle ?? (() => setOpen((value) => !value))}>{title}</button></h3>}
        <div id={content} className="sidebar-view-body" data-overview={showHeading} hidden={showHeading && !visible}>{children}</div>
    </div>;
}
