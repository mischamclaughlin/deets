import { spacingModes, type SpacingAxis, type SpacingMode } from './layout-geometry.ts';
import { SliderValue } from './SliderValue.tsx';
import './LayoutPanel.css';

const modes = {
    between: { label: 'Space between', tooltip: 'Place the end items at the target edges and space the items equally.', boxes: [[2, 5], [13, 5], [24, 5]] },
    around: { label: 'Space around', tooltip: 'Leave half an inner gap at each target edge.', boxes: [[5, 5], [13, 5], [21, 5]] },
    evenly: { label: 'Space evenly', tooltip: 'Leave the same gap between items and at both target edges.', boxes: [[6, 5], [13, 5], [20, 5]] },
    fill: { label: 'Fill', tooltip: 'Reserve the gap, then divide the remaining space equally between item boxes.', boxes: [[2, 7], [12, 7], [22, 7]] },
} satisfies Record<SpacingMode, { label: string; tooltip: string; boxes: number[][] }>;

export function SpacingControls({ axis, selected, gap, maxGap = 0, disabled, unavailable,
    onAxisChange, onSpacing, onGapChange }: {
    axis: SpacingAxis;
    selected?: SpacingMode;
    gap?: number;
    maxGap?: number;
    disabled?: boolean;
    unavailable?: Partial<Record<SpacingMode, string>>;
    onAxisChange: (axis: SpacingAxis) => void;
    onSpacing: (mode: SpacingMode) => void;
    onGapChange?: (gap: number) => void;
}) {
    return <div className="spacing-controls">
        <div className="spacing-settings">
            <div className="arrange-strip" role="group" aria-label="Spacing direction">
                {(['row', 'column'] as const).map((choice) => <button key={choice} type="button" className="arrange-button"
                    aria-pressed={axis === choice} disabled={disabled} onClick={() => onAxisChange(choice)}>
                    {choice === 'row' ? 'Row' : 'Column'}
                </button>)}
            </div>
            {gap !== undefined && onGapChange && <div className="spacing-gap"
                data-tooltip="Set an exact gap for Fill or a minimum inner gap for the other modes.">
                <span className="arrange-label">Gap</span>
                <SliderValue label="Spacing gap" value={gap} min={0} max={maxGap} disabled={disabled} onChange={onGapChange} />
            </div>}
        </div>
        <div className="spacing-choices" role="group" aria-label="Spacing">
            {spacingModes.map((mode) => {
                const { label, tooltip, boxes } = modes[mode];
                const name = mode === 'fill' ? `Fill ${axis === 'row' ? 'width' : 'height'}` : label;
                const reason = unavailable?.[mode];
                return <button key={mode} type="button" className="arrange-button spacing-choice"
                    aria-label={name} aria-pressed={selected === undefined ? undefined : selected === mode}
                    aria-disabled={disabled || !!reason} data-tooltip={reason ?? tooltip} data-tooltip-trigger={reason ? true : undefined}
                    onClick={() => { if (!disabled && !reason) onSpacing(mode); }}>
                    <svg width="25" height="25" viewBox="0 0 30 30" fill="currentColor" aria-hidden="true">
                        <g transform={axis === 'column' ? 'rotate(90 15 15)' : undefined}>
                            <path d="M1.5 8v14m28-14v14" stroke="currentColor" opacity=".65" />
                            {boxes.map(([x, width]) => <rect key={x} x={x} y="11" width={width} height="8" rx="1" />)}
                        </g>
                    </svg>
                    {name}
                </button>;
            })}
        </div>
    </div>;
}
