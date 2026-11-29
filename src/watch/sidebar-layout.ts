export const sidebarSides = ["left", "right"] as const;
export type SidebarSide = typeof sidebarSides[number];
export const paneNames = { document: "Document", layers: "Layers", inspector: "Inspector" } as const;
export type SidebarPane = keyof typeof paneNames;
export type SidebarLayout = Record<SidebarSide, SidebarPane[]>;
export const defaultSidebarLayout: SidebarLayout = { left: ["document"], right: ["layers", "inspector"] };

export function parseSidebarLayout(value: unknown): SidebarLayout {
    if (!value || typeof value !== "object" || !("left" in value) || !("right" in value) ||
        !Array.isArray(value.left) || !Array.isArray(value.right)) return defaultSidebarLayout;
    const panes = [...value.left, ...value.right];
    const expected = Object.keys(paneNames);
    if (panes.length !== expected.length || !expected.every((pane) => panes.includes(pane))) return defaultSidebarLayout;
    return { left: value.left, right: value.right };
}

export type PanePosition = { side: SidebarSide; index: number };

export function panePosition(layout: SidebarLayout, pane: SidebarPane): PanePosition {
    const side = layout.left.includes(pane) ? "left" : "right";
    return { side, index: layout[side].indexOf(pane) };
}

export function moveSidebarPane(layout: SidebarLayout, pane: SidebarPane, destination: PanePosition): SidebarLayout {
    const next = {
        left: layout.left.filter((item) => item !== pane),
        right: layout.right.filter((item) => item !== pane),
    };
    const index = Math.min(next[destination.side].length, Math.max(0, destination.index));
    const current = panePosition(layout, pane);
    if (current.side === destination.side && current.index === index) return layout;
    next[destination.side].splice(index, 0, pane);
    return next;
}
