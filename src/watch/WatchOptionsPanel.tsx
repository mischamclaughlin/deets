import { useId, useRef, useState } from "react";
import {
    WATCH_COLOUR_NAME_LIMIT, WATCH_OPTION_LIMIT, canToggleWatchSeconds,
    isDataTextSource, type SceneElement, type WatchColourChoice,
} from "../../shared/scene.ts";
import { ColourInput } from "./ColourInput.tsx";
import { activityParts, libraryCategories, libraryEntries } from "./library-catalogue.ts";
import { PresetList } from "./PresetList.tsx";
import "./WatchOptionsPanel.css";

const dataChoices = libraryEntries.filter(({ source }) => isDataTextSource(source) && activityParts[source]);
const dataNames = new Map<string, string>(dataChoices.map(({ source, label }) => [source, label]));
const colourKey = (name: string) => name.trim().toLowerCase();
const hexColour = (colour: number) => `#${colour.toString(16).padStart(6, "0")}`;

export function WatchColourChoices({ kind, choices = [], original, onChange }: {
    kind: "background" | "layer";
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
            data-tooltip="Offer another Day and Night colour pair on the watch. The design colours are the Original choice."
            onClick={() => {
                const usedNames = new Set(choices.map(({ name }) => colourKey(name)));
                let number = 1;
                while (usedNames.has(`colour ${number}`)) number++;
                onChange([...choices, { ...original, name: `Colour ${number}` }]);
                setExpandedId(String(choices.length));
            }}>Add {kind} colour</button>
        <PresetList label={`On-watch ${kind} colours`} presets={items} expandedId={selected?.id} onToggle={setExpandedId}
            preview={(choice) => <span className="preset-swatches" aria-hidden="true">
                <span className="preset-swatch" style={{ backgroundColor: hexColour(choice.colour) }} />
                <span className="preset-swatch" style={{ backgroundColor: hexColour(choice.nightColour) }} />
            </span>}>
            {selected && <>
                <WatchColourName key={selected.id} name={selected.name}
                    unavailable={choices.filter((_, index) => String(index) !== selected.id).map(({ name }) => colourKey(name))}
                    onChange={(name) => edit({ name })} />
                <ColourInput label="Day choice colour" value={selected.colour} onChange={(colour) => edit({ colour })} />
                <ColourInput label="Night choice colour" value={selected.nightColour} onChange={(nightColour) => edit({ nightColour })} />
                <button type="button" className="add-element preset-delete" onClick={() => {
                    onChange(choices.filter((_, index) => String(index) !== selected.id));
                    setExpandedId(undefined);
                }}>Remove colour choice</button>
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
        <label className="font-choice">Choice name
            <input type="text" value={draft ?? name} aria-invalid={!!error || undefined}
                aria-describedby={error ? errorId : undefined}
                onChange={(event) => { setDraft(event.currentTarget.value); setError(undefined); }}
                onBlur={(event) => {
                    if (cancelled.current) {
                        cancelled.current = false;
                        return;
                    }
                    const next = event.currentTarget.value.trim();
                    const key = colourKey(next);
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

export function WatchOptionsPanel({ element, onChange }: {
    element: SceneElement;
    onChange: (options: WatchOptions | undefined) => void;
}) {
    const options = element.watchOptions;
    const sources = options?.data ?? [];
    const alternatives = dataChoices.filter(({ source }) => source !== element.source && !sources.includes(source));
    function update(changes: WatchOptions) {
        const next = { ...options, ...changes };
        onChange(next.seconds || next.data?.length || next.colours?.length ? next : undefined);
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
        <WatchColourChoices kind="layer" choices={options?.colours}
            original={{ colour: element.colour, nightColour: element.nightColour }}
            onChange={(colours) => update({ colours: colours.length ? colours : undefined })} />
    </div>;
}
