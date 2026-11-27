import type { Scene, SceneElement } from "../../shared/scene.ts";
import type { GridArea, GridAreaBox } from "./grid-area.ts";

export function fillGridArea(scene: Scene, box: GridAreaBox | undefined, areas: readonly GridArea[], colour: number, followEdges: boolean, id: string): Scene {
    if (scene.elements.length >= 40) throw new Error("All 40 slots are in use. Delete an element to add a fill.");
    const element: SceneElement = { id, source: "areaFill", font: "widget", x: 0, y: 0, width: 1, height: 1,
        align: "centre", colour, nightColour: colour, visible: "both" };
    if (followEdges) {
        const coverage = areas.flatMap((area) => area.coverage ?? []);
        if (!coverage.length) throw new Error("Select a grid area to fill.");
        const x = Math.min(...coverage.map((run) => run.x));
        const y = Math.min(...coverage.map((run) => run.y));
        const width = Math.max(...coverage.map((run) => run.x + run.width)) - x;
        const height = Math.max(...coverage.map((run) => run.y + run.height)) - y;
        Object.assign(element, { x, y, width, height });
        element.areaFill = { width, height, rectangles: coverage.map((run) => [run.x - x, run.y - y, run.width, run.height]) };
    } else {
        if (!box) throw new Error("Select a grid area with a rectangular placement box.");
        Object.assign(element, box);
    }
    // Start behind existing artwork. The Layers list controls subsequent stacking.
    return { ...scene, elements: [element, ...scene.elements] };
}
