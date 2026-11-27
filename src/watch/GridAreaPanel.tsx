import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ActivityAddOptions, Scene } from "../../shared/scene.ts";
import { addElement, previewWatch } from "./api.ts";
import type { GridArea } from "./grid-area.ts";
import { placeElementsInArea } from "./grid-area-placement.ts";
import { elementName } from "./element-name.ts";
import { ElementPicker } from "./ElementPicker.tsx";
import { ColourInput } from "./ColourInput.tsx";
import { fillGridArea } from "./grid-area-fill.ts";
import type { LibrarySource } from "./library-catalogue.ts";
import "./ElementPicker.css";
import "./GridAreaPanel.css";
import { expandGroups, isSelectionLocked, type EditorLayout } from "./editor-layout.ts";

export function GridAreaPanel({ scene, layout, area, areas, selectionError, onSceneChange, onSelect }: {
    scene: Scene;
    layout?: EditorLayout;
    area?: GridArea;
    areas: readonly GridArea[];
    selectionError?: string;
    onSceneChange: (scene: Scene) => void;
    onSelect: (id: string) => void;
}) {
    const heading = useId();
    const areaCount = areas.length;
    const placementHint = `${areaCount > 1 ? "Use the combined rectangle" : "Use this area"} as the element’s box. Text size stays unchanged.`;
    const [existing, setExisting] = useState("");
    const [open, setOpen] = useState(false);
    const [adding, setAdding] = useState<LibrarySource>();
    const [pending, setPending] = useState<"fill" | "place">();
    const busy = pending !== undefined;
    const [error, setError] = useState<string>();
    const [fillColour, setFillColour] = useState(0x356e84);
    const [followEdges, setFollowEdges] = useState(true);
    const fillFollowsEdges = !area || followEdges;
    const request = useRef<AbortController | undefined>(undefined);
    const latest = useRef({ scene, areas, layout });
    useLayoutEffect(() => { latest.current = { scene, areas, layout }; }, [scene, areas, layout]);
    useEffect(() => () => request.current?.abort(), []);

    function dismiss() {
        request.current?.abort();
        request.current = undefined;
        setOpen(false);
        setAdding(undefined);
        setPending(undefined);
    }
    async function validateEdit(action: "fill" | "place", edit: (signal: AbortSignal) => Promise<{ next: Scene; id: string }>, source?: LibrarySource) {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setPending(action);
        setAdding(source);
        setError(undefined);
        try {
            const { next, id } = await edit(controller.signal);
            const placed = await previewWatch(next, false, controller.signal);
            if (controller.signal.aborted) return;
            if (latest.current.scene !== scene || latest.current.areas !== areas || latest.current.layout !== layout)
                throw new Error("The canvas or grid area changed. Select the area and try again.");
            onSceneChange(placed.scene);
            onSelect(id);
        } catch (failure) {
            if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "The grid area could not be edited.");
        } finally {
            if (request.current === controller) {
                request.current = undefined;
                setPending(undefined);
                setAdding(undefined);
            }
        }
    }
    function place(source?: LibrarySource, options?: ActivityAddOptions) {
        if (!area) return;
        return validateEdit("place", async (signal) => {
            const next = source ? (await addElement(scene, source, signal, options)).scene : scene;
            const ids = source ? next.elements.filter((element) => !scene.elements.some((item) => item.id === element.id)).map((item) => item.id) : [existing];
            return { next: placeElementsInArea(next, ids, area.box, layout), id: ids[0] };
        }, source);
    }
    function fill() {
        return validateEdit("fill", async () => {
            const id = `fill-${crypto.randomUUID()}`;
            return { next: fillGridArea(scene, area?.box, areas, fillColour, fillFollowsEdges, id), id };
        });
    }
    return <section className="grid-area-panel" aria-labelledby={heading} aria-busy={busy}>
        <h2 id={heading}>{areaCount > 1 ? `${areaCount} grid areas selected` : "Selected grid area"}
            {area && <span className="section-unit"> {area.box.width} × {area.box.height} px</span>}</h2>
        {selectionError && <p className="grid-area-selection-status" role="status">{selectionError}</p>}
        <label className="font-choice">Existing element
            <select value={existing} disabled={busy || !area} onChange={(event) => setExisting(event.target.value)}>
                <option value="">Choose an element…</option>
                {scene.elements.filter((element) => element.source !== "secondsRing").map((element) =>
                    <option key={element.id} value={element.id} disabled={isSelectionLocked(expandGroups([element.id], layout), layout)}>{elementName(scene, element.id)}</option>)}
            </select>
        </label>
        <div className="grid-area-actions">
            <button type="button" disabled={busy || !area || !existing || isSelectionLocked(expandGroups([existing], layout), layout)} data-tooltip={placementHint}
                onClick={() => void place()}>{pending === "place" && !adding ? "Placing…" : "Place element"}</button>
            <button type="button" disabled={busy || !area || scene.elements.length >= 40} aria-haspopup="dialog" aria-expanded={open} data-tooltip={placementHint}
                onClick={() => { setError(undefined); setOpen(true); }}>Add from library</button>
        </div>
        <div className="grid-area-actions">
            <ColourInput label="Fill colour" value={fillColour} onChange={setFillColour} disabled={busy} />
            <label className="font-choice">Fill shape
                <select value={fillFollowsEdges ? "edges" : "box"} disabled={busy}
                    onChange={(event) => setFollowEdges(event.currentTarget.value === "edges")}>
                    <option value="edges">Follow area edges</option>
                    <option value="box" disabled={!area}>Placement box</option>
                </select>
            </label>
            <button type="button" disabled={busy || scene.elements.length >= 40}
                onClick={() => void fill()}>{pending === "fill" ? "Filling…" : "Fill area"}</button>
        </div>
        {!open && error && <p className="typography-status" role="alert">{error}</p>}
        {open && <ElementPicker scene={scene} adding={adding} error={error} onAdd={(source, options) => void place(source, options)} onDismiss={dismiss} />}
    </section>;
}
