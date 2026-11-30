import { SettingsGroup } from "./SettingsGroup.tsx";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Scene } from '../../shared/scene.ts';
import { setLabelText } from './api.ts';
import { stageSelectionEdit } from './selection-edit.ts';
import { commonValue } from './selection-values.ts';

/** Literal labels use native glyph coverage and retain their accepted text on failure. */
export function TextLabelPanel({ scene, elementId, elementIds, onSceneChange }: {
    scene: Scene;
    elementId: string;
    elementIds?: readonly string[];
    onSceneChange: (scene: Scene) => void;
}) {
    const ids = elementIds ?? [elementId];
    const original = commonValue(scene.elements.filter((item) => ids.includes(item.id)).map((item) => item.text ?? ''));
    const [draft, setDraft] = useState<{ original: string | undefined; text: string }>();
    const text = draft?.original === original ? draft?.text ?? original : original;
    const canApply = text !== undefined && text !== original;
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const current = useRef(scene);
    const request = useRef<AbortController | undefined>(undefined);
    useLayoutEffect(() => { current.current = scene; }, [scene]);
    useEffect(() => () => request.current?.abort(), []);
    async function apply() {
        if (request.current || !canApply) return;
        const controller = new AbortController();
        const snapshot = scene;
        request.current = controller;
        setBusy(true);
        setError(undefined);
        try {
            const next = await stageSelectionEdit(snapshot, ids, async (working, id, signal) =>
                (await setLabelText(working, id, text, signal)).scene, controller.signal);
            if (controller.signal.aborted) return;
            if (current.current !== snapshot) throw new Error('Your canvas changed. Apply the text again.');
            onSceneChange(next);
            setDraft(undefined);
        } catch (failure) {
            if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'The text could not be updated.');
        } finally {
            if (request.current === controller) {
                request.current = undefined;
                setBusy(false);
            }
        }
    }
    return <SettingsGroup title="Custom text" busy={busy}>
        <form onSubmit={(event) => { event.preventDefault(); void apply(); }}>
            <label className="font-choice" htmlFor="custom-text-value">Text
                <input id="custom-text-value" type="text" value={text ?? ''} placeholder={original === undefined ? 'Mixed' : undefined}
                    maxLength={80} disabled={busy}
                    aria-invalid={!!error} aria-describedby={error ? 'custom-text-error' : undefined}
                    onChange={(event) => { setDraft({ original, text: event.target.value }); setError(undefined); }}
                    onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                            event.stopPropagation();
                            setDraft(undefined);
                            setError(undefined);
                        }
                    }} />
            </label>
            <button className="font-upload" type="submit" disabled={busy || !canApply}>{busy ? 'Applying…' : 'Apply text'}</button>
        </form>
        {error && <p id="custom-text-error" className="typography-status" role="alert">{error}</p>}
    </SettingsGroup>;
}
