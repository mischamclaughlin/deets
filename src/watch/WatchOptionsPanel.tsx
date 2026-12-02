import { useId, useRef, useState, type SetStateAction } from "react";
import {
    WATCH_COLOUR_NAME_LIMIT, WATCH_OPTION_LIMIT, canToggleWatchSeconds,
    isDataTextSource, type Scene, type SceneElement, type WatchColourChoice,
} from "../../shared/scene.ts";
import { ColourInput } from "./ColourInput.tsx";
import { activityParts, libraryCategories, libraryEntries } from "./library-catalogue.ts";
import { PresetList } from "./PresetList.tsx";
import { SettingsGroup } from "./SettingsGroup.tsx";
import { elementName } from "./element-name.ts";
import "./WatchOptionsPanel.css";

const dataChoices = libraryEntries.filter(({ source }) => isDataTextSource(source) && activityParts[source]);
const dataNames = new Map<string, string>(dataChoices.map(({ source, label }) => [source, label]));
const hexColour = (colour: number) => `#${colour.toString(16).padStart(6, "0")}`;

const colourNameKey = (name: string) => name.trim().toLowerCase();

function ColourSwatches({ colour, nightColour }: Omit<WatchColourChoice, "name">) {
    return <span className="preset-swatches" aria-hidden="true">
        <span className="preset-swatch" style={{ backgroundColor: hexColour(colour) }} />
        <span className="preset-swatch" style={{ backgroundColor: hexColour(nightColour) }} />
    </span>;
}

function WatchColourChoices({ label, choices = [], original, onChange }: {
    label: string;
    choices?: readonly WatchColourChoice[];
    original: Omit<WatchColourChoice, "name">;
    onChange: (choices: WatchColourChoice[]) => void;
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
        <PresetList label={label} presets={items} expandedId={selected?.id} onToggle={setExpandedId}
            preview={(choice) => <ColourSwatches colour={choice.colour} nightColour={choice.nightColour} />}>
            {selected && <>
                <WatchColourName key={selected.id} name={selected.name}
                    unavailable={items.filter(({ id }) => id !== selected.id).map(({ name }) => colourNameKey(name))}
                    onChange={(name) => edit({ name })} />
                <ColourInput label="Day alternative colour" value={selected.colour} onChange={(colour) => edit({ colour })} />
                <ColourInput label="Night alternative colour" value={selected.nightColour} onChange={(nightColour) => edit({ nightColour })} />
                <button type="button" className="add-element preset-delete" onClick={() => {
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

type WatchOptions = NonNullable<SceneElement["watchOptions"]>;

function WatchLayerOptions({ element, onChange }: {
    element: SceneElement;
    onChange: (options: WatchOptions | undefined) => void;
}) {
    const options = element.watchOptions;
    const sources = options?.data ?? [];
    const alternatives = dataChoices.filter(({ source }) => source !== element.source && !sources.includes(source));
    function update(changes: WatchOptions) {
        const next = { ...options, ...changes };
        onChange(next.seconds || next.data?.length || next.colours !== undefined ? next : undefined);
    }
    return <div className="watch-options">
        {canToggleWatchSeconds(element.source) && <label className="guide-toggle">
            <input type="checkbox" checked={!!options?.seconds}
                onChange={(event) => update({ seconds: event.currentTarget.checked ? true : undefined })} />
            Allow seconds toggle
        </label>}
        {dataNames.has(element.source) && <div className="watch-option-data">
            <label className="font-choice">Data choices
                <select value="" disabled={sources.length >= WATCH_OPTION_LIMIT || !alternatives.length}
                    data-tooltip="Offer alternative readings in this layer’s existing box. A linked icon follows the selected reading."
                    onChange={(event) => {
                        const source = event.currentTarget.value;
                        if (source) update({ data: [...sources, source] });
                    }}>
                    <option value="" disabled>Add data choice…</option>
                    {libraryCategories.map((category) => {
                        const entries = alternatives.filter((entry) => entry.category === category.id);
                        return entries.length > 0 && <optgroup key={category.id} label={category.label}>
                            {entries.map(({ source, label }) => <option key={source} value={source}>{label}</option>)}
                        </optgroup>;
                    })}
                </select>
            </label>
            {!!sources.length && <ul className="watch-option-list" aria-label="On-watch data choices">
                {sources.map((source) => <li key={source}>
                    <span>{dataNames.get(source)}</span>
                    <button type="button" className="element-action-danger" aria-label={`Remove ${dataNames.get(source)} choice`}
                        onClick={() => {
                            const remaining = sources.filter((item) => item !== source);
                            update({ data: remaining.length ? remaining : undefined });
                        }}>×</button>
                </li>)}
            </ul>}
        </div>}
    </div>;
}

export function WatchSettingsPanel({ scene, onSceneChange }: {
    scene: Scene;
    onSceneChange: (update: SetStateAction<Scene>) => void;
}) {
    const [styleId, setStyleId] = useState<string>();
    const [layerId, setLayerId] = useState("");
    const styles = scene.colourPresets ?? [];
    const style = styles.find(({ id }) => id === styleId);
    const layers = scene.elements.filter(({ source }) => canToggleWatchSeconds(source) || dataNames.has(source));
    const layer = layers.find(({ id }) => id === layerId);
    const styleLinked = style && scene.elements.some((element) =>
        element.colourPresetId === style.id || element.nightColourPresetId === style.id ||
        element.zoneColourPresetIds?.includes(style.id) || element.nightZoneColourPresetIds?.includes(style.id));
    return <>
        <SettingsGroup title="Colour styles">
            {styles.length ? <PresetList label="On-watch colour styles" presets={styles} expandedId={style?.id} onToggle={setStyleId}
                preview={(preset) => <ColourSwatches colour={preset.colour} nightColour={preset.nightColour ?? preset.colour} />}>
                {style && <>
                    <WatchColourChoices key={style.id} label={`${style.name} alternatives`} choices={style.watchColours}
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
                original={{ colour: scene.background, nightColour: scene.nightBackground ?? 0 }}
                onChange={(choices) => onSceneChange((current) => {
                    const next = { ...current };
                    if (choices.length) next.watchBackgrounds = choices;
                    else delete next.watchBackgrounds;
                    return next;
                })} />
        </SettingsGroup>
        {!!layers.length && <SettingsGroup title="Seconds and data">
            <div className="watch-options">
                <label className="font-choice">Layer
                    <select value={layer?.id ?? ""} onChange={(event) => setLayerId(event.currentTarget.value)}>
                        <option value="" disabled>Choose a layer…</option>
                        {layers.map(({ id }) => <option key={id} value={id}>{elementName(scene, id)}</option>)}
                    </select>
                </label>
                {layer && <WatchLayerOptions key={layer.id} element={layer} onChange={(options) => onSceneChange((current) => ({
                    ...current,
                    elements: current.elements.map((element) => {
                        if (element.id !== layer.id) return element;
                        const next = { ...element };
                        if (options) next.watchOptions = options;
                        else delete next.watchOptions;
                        return next;
                    }),
                }))} />}
            </div>
        </SettingsGroup>}
    </>;
}
