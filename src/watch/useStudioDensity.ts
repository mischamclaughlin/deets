import { useState } from 'react';

export type StudioDensity = 'comfortable' | 'compact';
const storageKey = 'deets-studio-density';

/** A viewing preference only: never part of a design or its undo history. */
export function useStudioDensity() {
    const [density, setDensity] = useState<StudioDensity>(() => {
        try { return localStorage.getItem(storageKey) === 'compact' ? 'compact' : 'comfortable'; }
        catch { return 'comfortable'; }
    });
    function changeDensity(next: StudioDensity) {
        setDensity(next);
        try { localStorage.setItem(storageKey, next); }
        catch { /* The current session still works when browser storage is unavailable. */ }
    }
    return [density, changeDensity] as const;
}
