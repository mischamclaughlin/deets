import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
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
                <div>
                    <h1 id={id} ref={heading} tabIndex={-1}>{title}</h1>
                    <p>{description}</p>
                </div>
                {count && <span className="saved-designs-count">{count}</span>}
            </header>
            {children}
        </div>
    </main>;
}
