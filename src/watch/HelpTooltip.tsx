/** An explicit help trigger for guidance without an existing control. */
export function HelpTooltip({ label, text }: { label: string; text: string }) {
    return <button type="button" className="help-tooltip" aria-label={label}
        data-tooltip={text} data-tooltip-trigger>
        <span aria-hidden="true">ⓘ</span>
    </button>;
}
