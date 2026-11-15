import type { StudioDensity } from './useStudioDensity.ts';
import './studio.css';

export function DensityControl({ value, onChange }: { value: StudioDensity; onChange: (density: StudioDensity) => void }) {
    return <div className="studio-density" role="group" aria-label="Interface density">
        {(['comfortable', 'compact'] as const).map((density) => <button key={density} type="button"
            aria-pressed={value === density} onClick={() => onChange(density)}
            title={`${density === 'compact' ? 'Compact' : 'Comfortable'} interface spacing`}>
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
                {density === 'comfortable' ? <><rect x="3" y="3" width="14" height="5" rx="1.5" /><rect x="3" y="12" width="14" height="5" rx="1.5" /></>
                    : <><path d="M3 4h14M3 10h14M3 16h14" /><path d="M3 6h14M3 12h14M3 18h14" opacity=".35" /></>}
            </svg>
            {density === 'compact' ? 'Compact' : 'Comfortable'}
        </button>)}
    </div>;
}
