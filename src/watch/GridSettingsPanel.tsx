import { SliderValue } from "./SliderValue.tsx";
import { configureGridRings, maxGridRingSpacing, type GridSettings, type LinearGridAxis } from './grid.ts';
import './GridSettingsPanel.css';

export function GridSettingsPanel({ grid, size, inset, onChange, canAddLine, onAddLine }: {
    grid: GridSettings;
    size: number;
    inset: number;
    onChange: (grid: GridSettings) => void;
    canAddLine: boolean;
    onAddLine: (axis: LinearGridAxis) => void;
}) {
    const maxSpacing = maxGridRingSpacing(size, inset, grid.circumferences);
    const spacing = {
        min: 1, max: maxSpacing, value: Math.min(grid.circumferenceSpacing, maxSpacing),
        disabled: grid.circumferences === 0 || maxSpacing === 1,
    };
    const changeSpacing = (value: number) => onChange(configureGridRings(grid, { circumferenceSpacing: value }));
    return <div className="grid-settings">
        <div className="grid-axis-controls">
            {(['rows', 'columns'] as const).map((axis) => <div className="grid-axis" key={axis}>
                <button type="button" disabled={!canAddLine}
                    onClick={() => onAddLine(axis)}>+ {axis === 'rows' ? 'Horizontal' : 'Vertical'}</button>
                <label className="guide-toggle">
                    <input type="checkbox" checked={axis === 'rows' ? grid.curvedRows : grid.curvedColumns}
                        aria-label={`Curve ${axis === 'rows' ? 'horizontal' : 'vertical'} lines`}
                        onChange={(event) => onChange({ ...grid, [axis === 'rows' ? 'curvedRows' : 'curvedColumns']: event.target.checked })} />
                    Curved
                </label>
            </div>)}
        </div>
        <div className="grid-ring-controls">
            <label className="font-choice">Rings
                <select aria-label="Extra circumferences" value={grid.circumferences}
                    onChange={(event) => onChange(configureGridRings(grid, { circumferences: Number(event.target.value) }))}>
                    {Array.from({ length: 25 }, (_, count) => <option key={count} value={count}>{count}</option>)}
                </select>
            </label>
            <label className="font-choice">Start from
                <select aria-label="Ring starting edge" value={grid.circumferenceStart}
                    onChange={(event) => onChange(configureGridRings(grid, { circumferenceStart: event.target.value as 'inside' | 'outside' }))}>
                    <option value="outside">Outside</option><option value="inside">Inside</option>
                </select>
            </label>
        </div>
        <div className="control-heading">
            <label htmlFor="circumference-spacing">Spacing</label>
            <SliderValue label="Spacing" {...spacing} onChange={changeSpacing} />
        </div>
        <input id="circumference-spacing" type="range" {...spacing} step={1}
            onChange={(event) => changeSpacing(event.currentTarget.valueAsNumber)}
            data-tooltip="At the upper limit, spacing adjusts to fit all rings inside the usable radius." />
    </div>;
}
