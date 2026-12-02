import { useEffect, useRef, useState, type SetStateAction } from "react";
import type { ColourPreset, Scene, TextPreset, WatchMapping } from "../../shared/scene.ts";
import { setColourPresets, setElementsColourPreset, setTextPresets } from "./api.ts";
import type { DesignDocument } from "./design-file.ts";
import { defaultTextPresetId, textPresets } from "./text-presets.ts";
import { colourPresetDraft } from "./colour-presets.ts";

interface TextDraft { presets: TextPreset[]; defaultPresetId: string | null }
export type ColourChange =
    | { kind: "edit"; base: string; presets: ColourPreset[] }
    | { kind: "apply"; elementIds: string[]; presetId: string };
type TextChange = { base: string; draft: TextDraft };

export function savedTextDraft(scene: Scene): TextDraft {
    return { presets: textPresets(scene), defaultPresetId: defaultTextPresetId(scene) };
}

function validateText(scene: Scene, change: TextChange, signal?: AbortSignal) {
    if (change.base !== JSON.stringify(savedTextDraft(scene))) throw new Error("Text presets changed. Try that edit again.");
    return setTextPresets(scene, change.draft.presets, change.draft.defaultPresetId, signal);
}

function validateColour(scene: Scene, change: ColourChange, signal?: AbortSignal) {
    if (change.kind === "apply") return setElementsColourPreset(scene, change.elementIds, "both", change.presetId, signal);
    if (change.base !== JSON.stringify(colourPresetDraft(scene.colourPresets))) throw new Error("Colour presets changed. Try that edit again.");
    const alternatives = new Map(scene.colourPresets?.map(({ id, watchColours }) => [id, watchColours]));
    return setColourPresets(scene, change.presets.map((preset) => ({ ...preset, watchColours: alternatives.get(preset.id) })), signal);
}

interface PresetChangeState<T> {
    pending?: T;
    error?: string;
    update: (change: (previous: T | undefined) => T) => void;
}
export type TextPresetChanges = PresetChangeState<TextChange>;
export type ColourPresetChanges = PresetChangeState<ColourChange>;

interface EditorContext {
    scene: Scene;
    revision: number;
    getSnapshot: () => { document: DesignDocument; revision: number };
    setScene: (change: SetStateAction<Scene>) => void;
}

function usePresetChange<T>(
    { scene, revision, getSnapshot, setScene }: EditorContext,
    validate: (scene: Scene, change: T, signal?: AbortSignal) => Promise<WatchMapping>,
    debounce: (change: T) => number,
    fallback: string,
) {
    const current = useRef<{ revision: number; change: T }>(null);
    const [queued, setQueued] = useState<{ revision: number; change: T }>();
    const [error, setError] = useState<{ revision: number; message: string }>();
    const pending = queued?.revision === revision ? queued : undefined;

    useEffect(() => {
        if (!pending) return;
        const controller = new AbortController();
        const stillCurrent = () => {
            const latest = getSnapshot();
            return !controller.signal.aborted && current.current === pending && latest.revision === revision && latest.document.scene === scene;
        };
        const commit = async () => {
            try {
                const mapped = await validate(scene, pending.change, controller.signal);
                if (!stillCurrent()) return;
                setScene(mapped.scene);
            } catch (failure) {
                if (!stillCurrent()) return;
                setError({ revision, message: failure instanceof Error ? failure.message : fallback });
            }
            current.current = null;
            setQueued(undefined);
        };
        const timer = setTimeout(() => void commit(), debounce(pending.change));
        return () => { clearTimeout(timer); controller.abort(); };
    }, [pending, scene, revision, getSnapshot, setScene, validate, debounce, fallback]);

    return {
        pending: pending?.change,
        error: error?.revision === revision ? error.message : undefined,
        update: (change: (previous: T | undefined) => T) => {
            const next = { revision, change: change(current.current?.revision === revision ? current.current.change : undefined) };
            current.current = next;
            setQueued(next);
            setError(undefined);
        },
        capture: (revision: number) => current.current?.revision === revision ? current.current.change : undefined,
    };
}

const typingDelay = () => 200;
const colourDelay = (change: ColourChange) => change.kind === "edit" ? typingDelay() : 0;

export function useStylePresetChanges(editor: EditorContext) {
    const text = usePresetChange(editor, validateText, typingDelay, "The text preset could not be updated.");
    const colour = usePresetChange(editor, validateColour, colourDelay, "The colour preset could not be updated.");

    async function captureDesign(signal?: AbortSignal): Promise<DesignDocument> {
        // Validate the drafts visible at the click against the same click-time design.
        // Later edits and the editor's debounce can proceed independently.
        const { document: { scene, grid, layout }, revision } = editor.getSnapshot();
        const textChange = text.capture(revision);
        const colourChange = colour.capture(revision);
        const snapshot = structuredClone({ scene, grid, layout });
        if (textChange) snapshot.scene = (await validateText(snapshot.scene, textChange, signal)).scene;
        if (colourChange) snapshot.scene = (await validateColour(snapshot.scene, colourChange, signal)).scene;
        return snapshot;
    }

    return { text, colour, captureDesign };
}
