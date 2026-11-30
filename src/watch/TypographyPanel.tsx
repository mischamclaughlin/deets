import { SettingsGroup, type DisclosureState } from "./SettingsGroup.tsx";
import { SliderValue } from "./SliderValue.tsx";
import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import { inheritsFont, type Scene, type SceneElement, type TextPreset, type Typography } from "../../shared/scene.ts";
import { setFontInheritance, setSelectionTypography, setTextPresets, setTypography } from "./api.ts";
import { TextAlignmentControls } from "./TextAlignmentControls.tsx";
import { defaultTextPresetId, newTextPreset, nextTextPresetId, textPresets } from "./text-presets.ts";
import { typographyControls } from "./typography.ts";
import { FontPicker, type UploadedFont } from "./FontPicker.tsx";
import { stageSelectionEdit } from "./selection-edit.ts";
import { commonValue } from "./selection-values.ts";
import { applyBatchPreset } from "./batch-presets.ts";
import { TextPresetMetrics } from "./TextPresetMetrics.tsx";

interface Props {
    scene: Scene;
    elementId: string;
    elementIds?: readonly string[];
    onSceneChange: (scene: SetStateAction<Scene>) => void;
    uploads: UploadedFont[];
    onUpload: (font: UploadedFont) => void;
    sections: Record<"alignment" | "font" | "metrics", DisclosureState>;
}

function displayedTypography(scene: Scene, element: SceneElement): Typography {
    return element.typography ?? {
        family: inheritsFont(element) ? scene.fontFamily ?? "time" : element.font === "widget" || element.font === "date" ? "widget" : "time",
        size: element.height,
        thickness: 0,
        width: 100,
        letterSpacing: 1,
    };
}

type TextPresetDraft = Omit<TextPreset, "id">;
type PresetChange = { kind: "apply"; id: string | null } | { kind: "create"; draft: TextPresetDraft };

/** Every accepted edit comes back through the native glyph and layout validator. */
export function TypographyPanel({ scene, elementId, elementIds, onSceneChange, uploads, onUpload, sections }: Props) {
    const element = scene.elements.find((item) => item.id === elementId)!;
    const elements = elementIds ? scene.elements.filter((item) => elementIds.includes(item.id)) : [element];
    const fontSource = commonValue(elements.map((item) => inheritsFont(item) ? "inherit" : "custom"));
    const canChooseFamily = elements.every((item) => !inheritsFont(item));
    const presetId = commonValue(elements.map((item) => item.textPresetId ?? ""));
    const [pendingInheritance, setPendingInheritance] = useState<boolean>();
    const [draft, setDraft] = useState<Partial<Typography>>();
    const presets = textPresets(scene);
    const [pendingPreset, setPendingPreset] = useState<PresetChange>();
    const [presetDraft, setPresetDraft] = useState<TextPresetDraft>();
    const newPresetButton = useRef<HTMLButtonElement>(null);
    const closePresetForm = useCallback(() => {
        setPresetDraft(undefined);
        requestAnimationFrame(() => {
            const button = newPresetButton.current;
            if (button && button.ownerDocument.activeElement === button.ownerDocument.body) button.focus({ preventScroll: true });
        });
    }, [setPresetDraft]);
    const applyingDefaults = pendingPreset?.kind === "apply";
    const creatingPreset = pendingPreset?.kind === "create";
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const pending = pendingPreset !== undefined || pendingInheritance !== undefined;
    const lockedMetrics = elements.some((item) => !!item.textPresetId);
    const selectedStyles = elements.map((item) => displayedTypography(scene, item).family);
    const family = fontSource === "inherit" ? scene.fontFamily ?? "time"
        : draft?.family ?? commonValue(selectedStyles);
    useEffect(() => {
        if (pendingInheritance === undefined) return;
        const controller = new AbortController();
        void stageSelectionEdit(scene, elementIds ?? [elementId], async (next, id, signal) =>
            (await setFontInheritance(next, id, pendingInheritance, signal)).scene, controller.signal).then((next) => {
            if (controller.signal.aborted) return;
            onSceneChange(next);
            setPendingInheritance(undefined);
            setError(undefined);
        }).catch((failure) => {
            if (controller.signal.aborted) return;
            setPendingInheritance(undefined);
            setError(failure instanceof Error ? failure.message : "The font choice could not be changed.");
        });
        return () => controller.abort();
    }, [pendingInheritance, scene, elementId, elementIds, onSceneChange]);

    useEffect(() => {
        if (!draft) return;
        const controller = new AbortController();
        const timer = setTimeout(() => {
            setBusy(true);
            const request = elementIds
                ? setSelectionTypography(scene, elementIds, draft, controller.signal)
                : setTypography(scene, elementId, { ...displayedTypography(scene, scene.elements.find((item) => item.id === elementId)!), ...draft }, controller.signal);
            void request
                .then((layout) => {
                    if (controller.signal.aborted) return;
                    onSceneChange(layout.scene);
                    setDraft(undefined);
                    setBusy(false);
                    setError(undefined);
                })
                .catch((failure) => {
                    if (controller.signal.aborted) return;
                    setError(failure instanceof Error ? failure.message : "The font could not be generated.");
                    setDraft(undefined);
                    setBusy(false);
                });
        }, 200);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [draft, scene, elementId, elementIds, onSceneChange]);

    useEffect(() => {
        if (pendingPreset === undefined) return;
        const controller = new AbortController();
        let request: Promise<Scene>;
        if (pendingPreset.kind === "create") {
            const existing = textPresets(scene);
            const preset = { ...pendingPreset.draft, id: nextTextPresetId(existing) };
            request = setTextPresets(scene, [...existing, preset], defaultTextPresetId(scene) ?? preset.id, controller.signal)
                .then((mapping) => mapping.scene);
        } else {
            request = applyBatchPreset(scene, elementIds ?? [elementId], { kind: "text", presetId: pendingPreset.id }, controller.signal);
        }
        void request.then((next) => {
            if (controller.signal.aborted) return;
            onSceneChange((current) => current === scene ? next : current);
            if (pendingPreset.kind === "create") closePresetForm();
            setDraft(undefined);
            setPendingPreset(undefined);
            setError(undefined);
        }).catch((failure) => {
            if (controller.signal.aborted) return;
            setPendingPreset(undefined);
            setError(failure instanceof Error ? failure.message
                : pendingPreset.kind === "create" ? "The text preset could not be created." : "The text preset could not be applied.");
        });
        return () => controller.abort();
    }, [pendingPreset, scene, elementId, elementIds, onSceneChange, closePresetForm]);

    function change(next: Partial<Typography>) {
        setDraft((current) => ({ ...current, ...next }));
        setError(undefined);
    }

    return <>
        <SettingsGroup title="Alignment" {...sections.alignment}>
            <TextAlignmentControls scene={scene} elementIds={elementIds ?? [elementId]} onSceneChange={onSceneChange} />
        </SettingsGroup>
        <SettingsGroup title="Font" {...sections.font}>
            {presets.length > 0 && <label className="font-choice">
                Text preset
                <select data-tooltip="Typography follows the selected preset. Choose Custom to adjust these values independently."
                    value={pendingPreset?.kind === "apply" ? pendingPreset.id ?? "" : presetId ?? "__mixed__"}
                    disabled={pending || busy || !!draft}
                    onChange={(event) => { setPendingPreset({ kind: "apply", id: event.target.value || null }); setError(undefined); }}>
                    {presetId === undefined && <option value="__mixed__" disabled>Mixed</option>}
                    <option value="">Custom</option>
                    {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
                </select>
            </label>}
            {presetDraft ? <form aria-label="New text preset" className="inspector-preset-form" onKeyDown={(event) => {
                if (event.key !== "Escape" || creatingPreset) return;
                event.preventDefault();
                event.stopPropagation();
                setError(undefined);
                closePresetForm();
            }} onSubmit={(event) => {
                event.preventDefault();
                if (pending || busy || draft || !presetDraft.name.trim() || presets.length >= 20) return;
                setError(undefined);
                setPendingPreset({ kind: "create", draft: { ...presetDraft, name: presetDraft.name.trim() } });
            }}>
                <label className="font-choice">Preset name
                    <input type="text" name="preset-name" autoFocus required maxLength={40} disabled={creatingPreset}
                        value={presetDraft.name} onChange={(event) => setPresetDraft({ ...presetDraft, name: event.target.value })} />
                </label>
                <TextPresetMetrics metrics={presetDraft} disabled={creatingPreset} labelPrefix="Preset "
                    onChange={(metrics) => setPresetDraft((current) => current && { ...current, ...metrics })} />
                <div className="element-box-actions">
                    <button type="submit" disabled={pending || busy || !!draft || !presetDraft.name.trim() || presets.length >= 20}>Save preset</button>
                    <button type="button" disabled={creatingPreset} onClick={() => {
                        setError(undefined);
                        closePresetForm();
                    }}>Cancel</button>
                </div>
            </form> : <button ref={newPresetButton} type="button" className="add-element" disabled={pending || busy || !!draft || presets.length >= 20}
                data-tooltip={presets.length >= 20 ? "This design already has 20 text presets." : "Save reusable text size, thickness, width and spacing."}
                onClick={() => {
                    const { name, size, thickness, width, letterSpacing } = newTextPreset(presets, displayedTypography(scene, element));
                    setPresetDraft({ name, size, thickness, width, letterSpacing });
                    setError(undefined);
                }}>New text preset</button>}
            {creatingPreset && <p className="typography-status" role="status">Creating text preset…</p>}
            {presetDraft && error && <p className="typography-status" role="alert">{error}</p>}
            <label className="font-choice">
                Font source
                <select data-tooltip="Inherit the shared watch font from Styles, or choose a custom font for this element."
                    value={fontSource ?? ""} disabled={pending || busy || !!draft}
                    onChange={(event) => { setError(undefined); setPendingInheritance(event.target.value === "inherit"); }}>
                    {fontSource === undefined && <option value="" disabled>Mixed</option>}
                    <option value="inherit">Inherit watch font</option>
                    <option value="custom">Custom font</option>
                </select>
            </label>
            <FontPicker family={family} selectedStyles={selectedStyles} uploads={uploads} onUpload={onUpload} disabled={pending || !canChooseFamily}
                onChange={(family) => change({ family })} />
        </SettingsGroup>
        <SettingsGroup title="Size and spacing" {...sections.metrics}>
            {typographyControls.map(({ key, label, min, max, unit }) => {
                const value = draft?.[key] ?? commonValue(elements.map((item) => displayedTypography(scene, item)[key]));
                return <div className="typography-control" key={key}>
                    <div className="control-heading">
                        <label htmlFor={`type-${key}`}>{label}</label>
                        <SliderValue label={label} value={value} min={min} max={max} unit={unit}
                            disabled={lockedMetrics || pending}
                            onChange={(value) => change({ [key]: value })} />
                    </div>
                    <input id={`type-${key}`} type="range" min={min} max={max} step={1}
                        value={value ?? displayedTypography(scene, element)[key]} aria-valuetext={value === undefined ? "Mixed" : undefined}
                        disabled={lockedMetrics || pending}
                        onChange={(event) => change({ [key]: Number(event.target.value) })} />
                </div>;
            })}
        </SettingsGroup>
        {(busy || applyingDefaults || pendingInheritance !== undefined || (!presetDraft && error)) && (
            <p className="typography-status" role={!presetDraft && error ? "alert" : "status"}>
                {(!presetDraft && error) || (applyingDefaults ? "Applying text preset…" : pendingInheritance !== undefined ? "Updating font choice…" : "Generating glyphs…")}
            </p>
        )}
    </>;
}
