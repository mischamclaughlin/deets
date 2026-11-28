import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { HelpTooltip } from "./HelpTooltip.tsx";
import './SavedDesignsPage.css';

export function DesignCollectionPage({ title, description, count, children }: {
    title: string;
    description: string;
    count?: string;
    children: ReactNode;
}) {
    const id = useId();
    const heading = useRef<HTMLHeadingElement>(null);
    useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
    return <main className="saved-designs-page" aria-labelledby={id}>
        <div className="saved-designs-content">
            <header className="saved-designs-intro">
                <div className="help-tooltip-label">
                    <h1 id={id} ref={heading} tabIndex={-1}>{title}</h1>
                    <HelpTooltip label={`About ${title.toLowerCase()}`} text={description} />
                </div>
                {count && <span className="saved-designs-count">{count}</span>}
            </header>
            {children}
        </div>
    </main>;
}
