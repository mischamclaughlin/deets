import { useId, useLayoutEffect, useRef, useState, type SetStateAction } from "react";
import {
    WATCH_COLOUR_NAME_LIMIT, WATCH_OPTION_LIMIT, canToggleWatchSeconds,
    isDataTextSource, watchGraphMinimums, type Scene, type SceneElement, type WatchColourChoice, type WatchColourPreview, type WatchMapping, type WatchSwapPreview,
} from "../../shared/scene.ts";
import { addSwapElement, addSwapIcon } from "./api.ts";
import { importIcon } from "./import-icon.ts";
import { ColourInput } from "./ColourInput.tsx";
import { activityParts, libraryCategories, libraryEntries, type LibraryEntry, type LibrarySource } from "./library-catalogue.ts";
import { PresetList } from "./PresetList.tsx";
import { SettingsGroup } from "./SettingsGroup.tsx";
import { elementName } from "./element-name.ts";
import "./WatchOptionsPanel.css";

const dataChoices = libraryEntries.filter(({ source }) => isDataTextSource(source) && activityParts[source]);
const graphChoices = libraryEntries.filter(({ source }) => Object.hasOwn(watchGraphMinimums, source));
const sourceNames = new Map<string, string>(libraryEntries.map(({ source, label }) => [source, label]));
const dataSources = new Set<string>(dataChoices.map(({ source }) => source));
const hexColour = (colour: number) => `#${colour.toString(16).padStart(6, "0")}`;

const colourNameKey = (name: string) => name.trim().toLowerCase();

function ColourSwatches({ colour, nightColour }: Omit<WatchColourChoice, "name">) {
    return <span className="preset-swatches" aria-hidden="true">
        <span className="preset-swatch" style={{ backgroundColor: hexColour(colour) }} />
        <span className="preset-swatch" style={{ backgroundColor: hexColour(nightColour) }} />
    </span>;
}

interface WatchChoice {
    id: string;
    name: string;
}

function WatchChoicePreview({ label, accessibleLabel, choices, previewed, onPreview }: {
    label: string;
    accessibleLabel?: string;
    choices: readonly WatchChoice[];
    previewed?: string;
    onPreview: (id: string | undefined) => void;
}) {
    if (!choices.length) return null;
    return <label className="font-choice">{label}
        <select aria-label={accessibleLabel ?? label} value={previewed ?? ""}
            onChange={(event) => onPreview(event.currentTarget.value || undefined)}>
            <option value="">Original</option>
            {choices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
    </label>;
}

function WatchChoiceList({ label, choices, removeLabel, onRemove, focusFallback, disabled }: {
    label: string;
    choices: readonly WatchChoice[];
    removeLabel: (name: string) => string;
    onRemove: (id: string) => void;
    focusFallback: () => void;
    disabled?: boolean;
}) {
    const [expandedId, setExpandedId] = useState<string>();
    const expanded = choices.find(({ id }) => id === expandedId);
    return <PresetList label={label} presets={choices} expandedId={expanded?.id} onToggle={setExpandedId}>
        {expanded && <button type="button" className="add-element preset-delete" aria-label={removeLabel(expanded.name)}
            disabled={disabled} onClick={(event) => {
                const row = event.currentTarget.closest("li");
                const neighbour = row?.nextElementSibling ?? row?.previousElementSibling;
                const opener = neighbour?.querySelector<HTMLButtonElement>(".preset-row");
                if (opener) opener.focus();
                else requestAnimationFrame(focusFallback);
                onRemove(expanded.id);
                setExpandedId(undefined);
            }}>{removeLabel(expanded.name)}</button>}
    </PresetList>;
}

function WatchColourChoices({ label, choices = [], original, onChange, previewed, onPreview }: {
    label: string;
    choices?: readonly WatchColourChoice[];
    original: Omit<WatchColourChoice, "name">;
    onChange: (choices: WatchColourChoice[]) => void;
    previewed?: string;
    onPreview?: (name: string) => void;
}) {
    const [expandedId, setExpandedId] = useState<string>();
    const items = choices.map((choice, index) => ({ ...choice, id: String(index) }));
    const selected = items.find(({ id }) => id === expandedId);
    function edit(changes: Partial<WatchColourChoice>) {
        onChange(choices.map((choice, index) => String(index) === expandedId ? { ...choice, ...changes } : choice));
    }
    return <div className="preset-library watch-option-colours">
        <button type="button" className="add-element" disabled={choices.length >= WATCH_OPTION_LIMIT}
            data-tooltip="Offer an alternative Day and Night colour pair on the watch. The editor colours remain the Original choice."
            onClick={() => {
                const names = new Set(choices.map(({ name }) => colourNameKey(name)));
                let number = 1;
                while (names.has(`colour ${number}`)) number++;
                onChange([...choices, { ...original, name: `Colour ${number}` }]);
                setExpandedId(String(choices.length));
            }}>Add colour alternative</button>
        {onPreview && <WatchChoicePreview label="Preview colour" accessibleLabel={"Preview " + label.toLowerCase()}
            choices={choices.map(({ name }) => ({ id: name, name }))} previewed={previewed}
            onPreview={(name) => onPreview(name ?? "")} />}
        <PresetList label={label} presets={items} expandedId={selected?.id} onToggle={setExpandedId}
            preview={(choice) => <ColourSwatches colour={choice.colour} nightColour={choice.nightColour} />}>
            {selected && <>
                <WatchColourName key={selected.id} name={selected.name}
                    unavailable={items.filter(({ id }) => id !== selected.id).map(({ name }) => colourNameKey(name))}
                    onChange={(name) => {
                        if (previewed === selected.name) onPreview?.(name);
                        edit({ name });
                    }} />
                <ColourInput label="Day alternative colour" value={selected.colour} onChange={(colour) => edit({ colour })} />
                <ColourInput label="Night alternative colour" value={selected.nightColour} onChange={(nightColour) => edit({ nightColour })} />
                <button type="button" className="add-element preset-delete" onClick={() => {
                    if (previewed === selected.name) onPreview?.("");
                    onChange(choices.filter((_, index) => String(index) !== selected.id));
                    setExpandedId(undefined);
                }}>Remove colour alternative</button>
            </>}
        </PresetList>
    </div>;
}

function WatchColourName({ name, unavailable, onChange }: {
    name: string;
    unavailable: readonly string[];
    onChange: (name: string) => void;
}) {
    const [draft, setDraft] = useState<string>();
    const [error, setError] = useState<string>();
    const cancelled = useRef(false);
    const errorId = useId();
    return <>
        <label className="font-choice">Alternative name
            <input type="text" value={draft ?? name} aria-invalid={!!error || undefined}
                aria-describedby={error ? errorId : undefined}
                onChange={(event) => { setDraft(event.currentTarget.value); setError(undefined); }}
                onBlur={(event) => {
                    if (cancelled.current) {
                        cancelled.current = false;
                        return;
                    }
                    const next = event.currentTarget.value.trim();
                    const key = colourNameKey(next);
                    if (!next || [...next].length > WATCH_COLOUR_NAME_LIMIT || /[\p{Cc}\p{Cs}]/u.test(next)) {
                        setError(`Enter a name from 1 to ${WATCH_COLOUR_NAME_LIMIT} characters.`);
                        return;
                    }
                    if (key === "original" || unavailable.includes(key)) {
                        setError("Choose a unique name. Original is reserved.");
                        return;
                    }
                    if (next !== name) onChange(next);
                    setDraft(undefined);
                    setError(undefined);
                }} onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== "Escape") return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.key === "Escape") {
                        cancelled.current = true;
                        setDraft(undefined);
                        setError(undefined);
                    }
                    event.currentTarget.blur();
                }} />
        </label>
        {error && <p className="typography-status" id={errorId} role="alert">{error}</p>}
    </>;
}

function WatchSourceChoices({ kind, original, sources = [], choices, onChange, previewedChoice, onPreview }: SwapPreviewControls & {
    kind: "data" | "graph";
    original: string;
    sources?: readonly string[];
    choices: readonly LibraryEntry[];
    onChange: (sources: string[] | undefined) => void;
}) {
    const addChoice = useRef<HTMLSelectElement>(null);
    const alternatives = choices.filter(({ source }) => source !== original && !sources.includes(source));
    const names = sources.map((source) => ({ id: source, name: sourceNames.get(source) ?? "Unavailable choice" }));
    return <div className={`watch-option-${kind}`}>
        <label className="font-choice">{kind === "data" ? "Data choices" : "Graph choices"}
            <select ref={addChoice} value="" disabled={sources.length >= WATCH_OPTION_LIMIT || !alternatives.length}
                data-tooltip={kind === "data"
                    ? "Offer alternative readings in this layer’s existing box. A linked icon follows the selected reading."
                    : "Choose alternative graphs that fit this layer’s existing box."}
                onChange={(event) => {
                    const source = event.currentTarget.value;
                    if (source) onChange([...sources, source]);
                }}>
                <option value="" disabled>Add {kind} choice…</option>
                {libraryCategories.map((category) => {
                    const entries = alternatives.filter((entry) => entry.category === category.id);
                    return entries.length > 0 && <optgroup key={category.id} label={category.label}>
                        {entries.map(({ source, label }) => <option key={source} value={source}>{label}</option>)}
                    </optgroup>;
                })}
            </select>
        </label>
        <WatchChoicePreview label={"Preview " + kind} choices={names} previewed={previewedChoice} onPreview={onPreview} />
        <WatchChoiceList label={`On-watch ${kind} choices`} choices={names}
            removeLabel={(name) => `Remove ${name} choice`}
            focusFallback={() => addChoice.current?.focus()}
            onRemove={(source) => {
                if (previewedChoice === source) onPreview(undefined);
                const remaining = sources.filter((item) => item !== source);
                onChange(remaining.length ? remaining : undefined);
            }} />
    </div>;
}

/** A linked icon shares its value's on-watch controls; graphs remain independent. */
function swapLayer(scene: Scene, element: SceneElement) {
    const value = scene.elements.find(({ id }) => id === element.activityId);
    return value && activityParts[value.source as LibrarySource]?.icon === element.source ? value : element;
}

interface SceneUpdates {
    scene: Scene;
    getSnapshot: () => { document: { scene: Scene }; revision: number };
    onSceneChange: (update: SetStateAction<Scene>) => void;
}

interface SwapPreviewControls {
    previewedChoice?: string;
    onPreview: (choiceId: string | undefined) => void;
}

function WatchElementChoices({ scene, getSnapshot, onSceneChange, element, swaps = [], onChange, previewedChoice, onPreview }: SceneUpdates & SwapPreviewControls & {
    element: SceneElement;
    swaps?: readonly string[];
    onChange: (sources: string[] | undefined) => void;
}) {
    const request = useRef<AbortController>(null);
    const fileInput = useRef<HTMLInputElement>(null);
    const addPanel = useRef<HTMLDetailsElement>(null);
    const [adding, setAdding] = useState(false);
    const [error, setError] = useState<string>();
    const assigned = new Set(scene.elements.flatMap(({ watchOptions }) => watchOptions?.swaps ?? []));
    const available = scene.elements.filter((candidate) => candidate.id !== element.id && !assigned.has(candidate.id) &&
        !candidate.watchOptions?.hide && !candidate.watchOptions?.swaps?.length && swapLayer(scene, candidate) === candidate);
    const replacementsFull = swaps.length >= WATCH_OPTION_LIMIT;
    const cannotAdd = adding || replacementsFull || scene.elements.length >= 40;
    const choices = swaps.map((id) => ({ id, name: elementName(scene, id) }));

    function closeAddPanel() {
        const panel = addPanel.current;
        if (!panel) return;
        if (panel.contains(panel.ownerDocument.activeElement)) panel.querySelector("summary")?.focus();
        panel.open = false;
    }

    useLayoutEffect(() => () => {
        request.current?.abort();
        request.current = null;
    }, []);

    async function addReplacement(load: (base: Scene, signal: AbortSignal) => Promise<WatchMapping>) {
        if (request.current || cannotAdd) return;
        const snapshot = getSnapshot();
        if (snapshot.document.scene !== scene) return;
        const controller = new AbortController();
        request.current = controller;
        setAdding(true);
        setError(undefined);
        try {
            const mapped = await load(scene, controller.signal);
            if (controller.signal.aborted) return;
            const current = getSnapshot();
            if (current.revision !== snapshot.revision || current.document.scene !== scene)
                throw new Error("Your design changed while adding the replacement. Choose the element again.");
            onSceneChange((currentScene) => currentScene === scene ? mapped.scene : currentScene);
            closeAddPanel();
        } catch (failure) {
            if (!controller.signal.aborted)
                setError(failure instanceof Error ? failure.message : "The replacement could not be added. Try again.");
        } finally {
            if (request.current === controller) {
                request.current = null;
                setAdding(false);
            }
        }
    }

    return <div className="watch-option-swaps" aria-busy={adding}>
        <details ref={addPanel} className="watch-swap-add">
            <summary className="sidebar-disclosure">Add replacement</summary>
            <div className="watch-swap-sources">
                <label className="font-choice">From this design
                    <select className="watch-swap-existing" value="" disabled={adding || replacementsFull || !available.length}
                        data-tooltip="A replacement appears in its designed position when selected. Linked activity icons follow their readings."
                        onChange={(event) => {
                            const id = event.currentTarget.value;
                            if (id) {
                                onPreview(undefined);
                                onChange([...swaps, id]);
                                closeAddPanel();
                            }
                        }}>
                        <option value="" disabled>Choose a layer…</option>
                        {available.map(({ id }) => <option key={id} value={id}>{elementName(scene, id)}</option>)}
                    </select>
                </label>
                <label className="font-choice">From Library
                    <select className="watch-swap-library" value="" disabled={cannotAdd}
                        data-tooltip="Add an element to this design as a replacement. It appears on the watch when selected."
                        onChange={(event) => {
                            const selected = event.currentTarget.value;
                            const source = selected === "areaFill" ? selected : libraryEntries.find((entry) => entry.source === selected)?.source;
                            if (source) void addReplacement((base, signal) => addSwapElement(base, element.id, source, signal));
                        }}>
                        <option value="" disabled>Choose a Library element…</option>
                        {libraryCategories.map((category) =>
                            <optgroup key={category.id} label={category.label}>
                                {libraryEntries.filter((entry) => entry.category === category.id).map(({ source, label }) =>
                                    <option key={source} value={source}>{label}</option>)}
                            </optgroup>)}
                        <option value="areaFill">Area fill</option>
                    </select>
                </label>
                <input ref={fileInput} type="file" accept=".png,.svg,image/png,image/svg+xml" hidden aria-label="Choose replacement icon file"
                    onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (file) void addReplacement(async (base, signal) => addSwapIcon(base, element.id, await importIcon(file, signal), signal));
                    }} />
                <button type="button" className="add-element" disabled={cannotAdd}
                    data-tooltip="Choose a local PNG or SVG icon to use as a replacement."
                    onClick={() => fileInput.current?.click()}>Import replacement icon</button>
            </div>
        </details>
        {adding && <p className="typography-status" role="status">Adding replacement…</p>}
        {error && <p className="typography-status" role="alert">{error}</p>}
        <WatchChoicePreview label="Preview replacement" choices={choices} previewed={previewedChoice} onPreview={onPreview} />
        <WatchChoiceList label="Replacement elements" choices={choices} disabled={adding}
            removeLabel={(name) => `Remove ${name} replacement`}
            focusFallback={() => addPanel.current?.querySelector("summary")?.focus()}
            onRemove={(id) => {
                if (previewedChoice === id) onPreview(undefined);
                const remaining = swaps.filter((item) => item !== id);
                onChange(remaining.length ? remaining : undefined);
            }} />
    </div>;
}

type WatchOptions = NonNullable<SceneElement["watchOptions"]>;

function WatchLayerOptions({ scene, getSnapshot, onSceneChange, element, onChange, preview, onPreview }: SceneUpdates & {
    element: SceneElement;
    onChange: (options: WatchOptions | undefined) => void;
    preview?: WatchSwapPreview;
    onPreview: (choice: WatchSwapPreview | undefined) => void;
}) {
    function previewControls(kind?: WatchSwapPreview["kind"]): SwapPreviewControls {
        return {
            previewedChoice: preview?.kind === kind ? preview?.choiceId : undefined,
            onPreview: (choiceId) => onPreview(choiceId ? { anchorId: element.id, choiceId, kind } : undefined),
        };
    }
    const options = element.watchOptions;
    const owner = scene.elements.find(({ watchOptions }) => watchOptions?.swaps?.includes(element.id));
    function update(changes: WatchOptions) {
        const next = { ...options, ...changes };
        if ("swaps" in changes && next.hiddenSwaps) {
            const hidden = next.hiddenSwaps.filter((id) => next.swaps?.includes(id));
            if (hidden.length) next.hiddenSwaps = hidden;
            else delete next.hiddenSwaps;
        }
        onChange(next.seconds || next.data?.length || next.graphs?.length || next.swaps?.length || next.hide ||
            next.colours !== undefined ? next : undefined);
    }
    return <div className="watch-options">
        {canToggleWatchSeconds(element.source) && <label className="guide-toggle watch-option-seconds">
            <input type="checkbox" checked={!!options?.seconds}
                onChange={(event) => update({ seconds: event.currentTarget.checked ? true : undefined })} />
            Allow seconds toggle
        </label>}
        {dataSources.has(element.source) && <WatchSourceChoices kind="data" original={element.source} {...previewControls("data")}
            sources={options?.data} choices={dataChoices} onChange={(data) => update({ data })} />}
        {Object.hasOwn(watchGraphMinimums, element.source) && <WatchSourceChoices kind="graph" original={element.source} {...previewControls("graphs")}
            sources={options?.graphs} choices={graphChoices.filter(({ source }) => {
                const minimum = watchGraphMinimums[source];
                return minimum.width <= element.width && minimum.height <= element.height;
            })} onChange={(graphs) => update({ graphs })} />}
        {owner ? <p className="typography-status">Replacement for {elementName(scene, owner.id)}.</p> : <>
            <label className="guide-toggle watch-option-hide">
                <input type="checkbox" checked={!!options?.hide}
                    onChange={(event) => update({ hide: event.currentTarget.checked ? true : undefined })} />
                Allow hiding on the watch
            </label>
            <WatchElementChoices scene={scene} getSnapshot={getSnapshot} onSceneChange={onSceneChange} element={element} swaps={options?.swaps}
                {...previewControls()} onChange={(swaps) => update({ swaps })} />
        </>}
    </div>;
}

export function WatchSettingsPanel({ scene, getSnapshot, onSceneChange, swapPreview, onSwapPreviewChange,
    colourPreview, onColourPreviewChange }: SceneUpdates & {
    colourPreview?: WatchColourPreview;
    onColourPreviewChange: (target: string, name: string) => void;
    swapPreview?: WatchSwapPreview;
    onSwapPreviewChange: (preview: WatchSwapPreview | undefined) => void;
}) {
    const [styleId, setStyleId] = useState<string>();
    const [layerId, setLayerId] = useState<string>();
    const configureLayer = useRef<HTMLSelectElement>(null);
    const layerList = useRef<HTMLDivElement>(null);
    const focusNewRow = useRef(false);
    const styles = scene.colourPresets ?? [];
    const style = styles.find(({ id }) => id === styleId);
    const selectedLayer = scene.elements.find(({ id }) => id === layerId);
    const layer = selectedLayer && swapLayer(scene, selectedLayer);
    const layers = scene.elements.filter((element) => swapLayer(scene, element) === element &&
        (element.watchOptions || element.id === layer?.id));
    const layerChoices = scene.elements.filter((element) => !swapLayer(scene, element).watchOptions);
    function openLayer(id: string | undefined) {
        onSwapPreviewChange(undefined);
        setLayerId(id);
        if (!id && layer && !layer.watchOptions) configureLayer.current?.focus();
    }
    useLayoutEffect(() => {
        if (!focusNewRow.current) return;
        focusNewRow.current = false;
        layerList.current?.querySelector<HTMLButtonElement>(".preset-row[aria-expanded='true']")?.focus();
    }, [layerId]);
    const styleLinked = style && scene.elements.some((element) =>
        element.colourPresetId === style.id || element.nightColourPresetId === style.id ||
        element.backgroundColourPresetId === style.id || element.nightBackgroundColourPresetId === style.id ||
        element.zoneColourPresetIds?.includes(style.id) || element.nightZoneColourPresetIds?.includes(style.id));
    return <>
        <SettingsGroup title="Colour styles">
            {styles.length ? <PresetList label="On-watch colour styles" presets={styles} expandedId={style?.id} onToggle={setStyleId}
                preview={(preset) => <ColourSwatches colour={preset.colour} nightColour={preset.nightColour ?? preset.colour} />}>
                {style && <>
                    <WatchColourChoices key={style.id} label={`${style.name} alternatives`} choices={style.watchColours}
                        previewed={colourPreview?.["style:" + style.id]}
                        onPreview={styleLinked ? (name) => onColourPreviewChange("style:" + style.id, name) : undefined}
                        original={{ colour: style.colour, nightColour: style.nightColour ?? style.colour }}
                        onChange={(choices) => onSceneChange((current) => ({
                            ...current,
                            colourPresets: current.colourPresets?.map((preset) => {
                                if (preset.id !== style.id) return preset;
                                const next = { ...preset };
                                if (choices.length) next.watchColours = choices;
                                else delete next.watchColours;
                                return next;
                            }),
                        }))} />
                    {!!style.watchColours?.length && !styleLinked && <p className="typography-status">Link this style to a layer or chart band to change it on the watch.</p>}
                </>}
            </PresetList> : <p className="typography-status">Create a colour preset in Styles to add on-watch alternatives.</p>}
        </SettingsGroup>
        <SettingsGroup title="Background">
            <WatchColourChoices label="Background alternatives" choices={scene.watchBackgrounds}
                previewed={colourPreview?.background} onPreview={(name) => onColourPreviewChange("background", name)}
                original={{ colour: scene.background, nightColour: scene.nightBackground ?? 0 }}
                onChange={(choices) => onSceneChange((current) => {
                    const next = { ...current };
                    if (choices.length) next.watchBackgrounds = choices;
                    else delete next.watchBackgrounds;
                    return next;
                })} />
        </SettingsGroup>
        {!!scene.elements.length && <SettingsGroup title="Element swap" onToggle={(event) => {
            if (event.target === event.currentTarget && !event.currentTarget.open) onSwapPreviewChange(undefined);
        }}>
            <label className="font-choice">Configure layer
                <select ref={configureLayer} aria-label="Configure layer" value="" disabled={!layerChoices.length} onChange={(event) => {
                    const id = event.currentTarget.value;
                    if (!id || id === layerId) return;
                    focusNewRow.current = true;
                    openLayer(id);
                }}>
                    <option value="" disabled>Choose a layer…</option>
                    {layerChoices.map(({ id }) => <option key={id} value={id}>{elementName(scene, id)}</option>)}
                </select>
            </label>
            <div ref={layerList} className="watch-layer-list">
                <PresetList label="On-watch layer options" presets={layers.map((element) => ({
                    id: element.id, name: elementName(scene, element.id),
                }))} expandedId={layer?.id} onToggle={openLayer}>
                    {layer && <>
                        {selectedLayer?.id !== layer.id && <p className="typography-status">Shares on-watch options with {elementName(scene, layer.id)}.</p>}
                        <WatchLayerOptions key={layer.id} scene={scene} getSnapshot={getSnapshot} onSceneChange={onSceneChange}
                            element={layer} preview={swapPreview?.anchorId === layer.id ? swapPreview : undefined}
                            onPreview={onSwapPreviewChange}
                            onChange={(options) => onSceneChange((current) => ({
                                ...current,
                                elements: current.elements.map((element) => {
                                    if (element.id !== layer.id) return element;
                                    const next = { ...element };
                                    if (options) next.watchOptions = options;
                                    else delete next.watchOptions;
                                    return next;
                                }),
                            }))} />
                    </>}
                </PresetList>
            </div>
        </SettingsGroup>}
    </>;
}
