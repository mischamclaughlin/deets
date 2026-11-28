import { createContext, useContext, useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const FeedbackHost = createContext<HTMLDivElement | null>(null);

export function WorkspaceFileActions({ children }: { children: ReactNode }) {
    const [host, setHost] = useState<HTMLDivElement | null>(null);
    return <FeedbackHost.Provider value={host}>
        <div className="workspace-file-actions" role="group" aria-label="Import and export">
            {children}
            <div className="file-action-notices" ref={setHost} />
        </div>
    </FeedbackHost.Provider>;
}

export function FileActionFeedback({ children, dismiss, error = false, inline = false }: {
    children: ReactNode;
    dismiss?: () => void;
    error?: boolean;
    inline?: boolean;
}) {
    const host = useContext(FeedbackHost);
    const [hovered, setHovered] = useState(false);
    const [focused, setFocused] = useState(false);
    const dismissible = !!dismiss;
    const expire = useEffectEvent(() => dismiss?.());

    useEffect(() => {
        if (!dismissible || hovered || focused) return;
        const timer = window.setTimeout(expire, error ? 12_000 : 6_000);
        return () => window.clearTimeout(timer);
    }, [dismissible, hovered, focused, error]);

    const notice = <div className={inline ? "file-action-notice file-action-notice-inline" : "file-action-notice"}
        onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)} onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
        }}>
        <div className="file-action-notice-body">{children}</div>
        {dismiss && <button type="button" className="file-action-dismiss" aria-label="Dismiss notification" onClick={dismiss}>×</button>}
    </div>;
    return inline ? notice : host && createPortal(notice, host);
}
