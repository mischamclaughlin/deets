const icons = {
    time: "M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18ZM12 7v5h4",
    date: "M4 6h16v14H4zM8 3v5m8-5v5M4 10h16M8 14h2m4 0h2M8 17h2",
    divider: "M4 12h16M4 8v8m16-8v8",
    icon: "M4 4h16v16H4zM4 17l5-5 4 4 3-3 4 4M15 8h.01",
    graph: "M4 4v16h16M8 16v-4m5 4V8m5 8V5",
    ring: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
    text: "M5 8V5h14v3M12 5v14m-4 0h8",
    value: "M10 4 6 20m12-16-4 16M5 9h15M3 15h15",
    fill: "M4 4h16v16H4zM4 10l6-6M4 16 16 4M6 20 20 6m-8 14 8-8m-2 8 2-2",
};

export type ElementIconKind = keyof typeof icons;

/** Small interface icons; these never enter the native watch scene. */
export function ElementIcon({ kind }: { kind: ElementIconKind }) {
    return <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
        strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d={icons[kind]} />
    </svg>;
}

export function LockIcon({ locked, size }: { locked: boolean; size: number }) {
    return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <rect x="5" y="10" width="14" height="11" rx="2" />
        <path d={locked ? "M8 10V6a4 4 0 0 1 8 0v4" : "M8 10V6a4 4 0 0 1 8 0"} />
    </svg>;
}
