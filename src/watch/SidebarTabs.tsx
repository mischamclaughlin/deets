export function SidebarTabs<T extends string>({ id, label, tabs, active, onChange }: {
    id: string;
    label: string;
    tabs: readonly { value: T; text: string; panel: string; tooltip?: string }[];
    active: T;
    onChange: (value: T) => void;
}) {
    const current = tabs.findIndex((tab) => tab.value === active);
    return <div className="sidebar-tabs" role="tablist" aria-label={label} onKeyDown={(event) => {
        let next: number;
        switch (event.key) {
            case "ArrowLeft": next = (current + tabs.length - 1) % tabs.length; break;
            case "ArrowRight": next = (current + 1) % tabs.length; break;
            case "Home": next = 0; break;
            case "End": next = tabs.length - 1; break;
            default: return;
        }
        event.preventDefault();
        onChange(tabs[next].value);
        event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
    }}>
        {tabs.map(({ value, text, panel, tooltip }) => <button key={value} type="button" role="tab"
            id={`${id}-tab-${value}`} aria-controls={panel} aria-selected={active === value}
            tabIndex={active === value ? 0 : -1} data-tooltip={tooltip} onClick={() => onChange(value)}>{text}</button>)}
    </div>;
}
