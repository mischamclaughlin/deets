import { createPortal } from "react-dom";
import { SidebarPaneGrip } from "./SidebarPaneGrip.tsx";
import { panePosition } from "./sidebar-layout.ts";
import { useSidebarDock } from "./useSidebarDock.ts";
import { SettingsGroup, type DisclosureState } from "./SettingsGroup.tsx";
import { HelpTooltip } from "./HelpTooltip.tsx";
import { EditorTooltips } from "./EditorTooltips.tsx";
import { SliderValue } from "./SliderValue.tsx";
import { DesignFileActions } from "./DesignFileActions.tsx";
import { DesignFilePanel } from "./DesignFilePanel.tsx";
import { activeSavedDesign, rememberActiveDesign } from "./saved-designs.ts";
import { prepareDesign, serialiseDesign } from "./design-file.ts";
import { SavedDesignsPage } from "./SavedDesignsPage.tsx";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { devices, inheritsFont, isClockSource, isDateSource, isEditableTextSource, type Scene, type WatchColourPreview, type WatchSwapPreview } from "../../shared/scene.ts";
import { copyElement, deleteElement, refreshFonts } from "./api.ts";
import { addGridLine, editGridLine, gridLines, type LinearGridAxis } from "./grid.ts";
import { guidePosition } from "./grid-details.ts";
import { GuideLayers } from "./GuideLayers.tsx";
import { SidebarViewFilter } from "./SidebarViewFilter.tsx";
import { SidebarViewSection } from "./SidebarViewSection.tsx";
import { LayersSection, type CollapsedLayers, type LayersView } from "./LayersSection.tsx";
import { DividerPanel } from "./DividerPanel.tsx";
import { DateDisplayPanel } from "./DateDisplayPanel.tsx";
import { ClockDisplayPanel } from "./ClockDisplayPanel.tsx";
import { LibraryPanel } from "./LibraryPanel.tsx";
import { elementLabel } from "./element-label.ts";
import { ActivitySettingsPanel } from "./ActivitySettingsPanel.tsx";
import { ElementBoxPanel } from "./ElementBoxPanel.tsx";
import { ElementsPanel } from "./ElementsPanel.tsx";
import { ColourPresetsPanel } from "./ColourPresetsPanel.tsx";
import { ElementColourPanel } from "./ElementColourPanel.tsx";
import { ElementActionsPanel } from "./ElementActionsPanel.tsx";
import { TextPresetsPanel } from "./TextPresetsPanel.tsx";
import { WatchFontPanel } from "./WatchFontPanel.tsx";
import type { UploadedFont } from "./FontPicker.tsx";
import { TypographyPanel } from "./TypographyPanel.tsx";
import { GridAreaPanel } from "./GridAreaPanel.tsx";
import type { GridArea } from "./grid-area.ts";
import { refreshGridAreaSelection } from "./grid-subdivision.ts";
import { mergeGridAreas, toggleGridArea } from "./grid-area-selection.ts";
import { GridLinePanel } from "./GridLinePanel.tsx";
import { GridSettingsPanel } from "./GridSettingsPanel.tsx";
import { GarminExportButton } from "./GarminExportButton.tsx";
import { SendToWatch } from "./SendToWatch.tsx";
import { WatchWorkspace } from "./WatchWorkspace.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";
import { WatchBackgroundPanel } from "./WatchBackgroundPanel.tsx";
import { WatchSettingsPanel } from "./WatchOptionsPanel.tsx";

import { useEditorHistory } from "./useEditorHistory.ts";
import { isSelectionLocked, movementLayout, selectionWithGroups } from "./editor-layout.ts";
import { GroupPanel } from "./GroupPanel.tsx";
import { maxEdgeClearance, type GroupArrangementOptions } from "./layout-geometry.ts";
import { selectElement } from "./history.ts";
import { stageSelectionEdit } from "./selection-edit.ts";
import { LayoutPanel } from "./LayoutPanel.tsx";
import { DraftsPage } from "./DraftsPage.tsx";
import { useDraftRecovery } from "./useDraftRecovery.ts";
import { TargetWatchPanel } from "./TargetWatchPanel.tsx";
import { TextLabelPanel } from "./TextLabelPanel.tsx";
import { BatchBoxPanel } from "./BatchBoxPanel.tsx";
import { useStylePresetChanges } from "./useStylePresetChanges.ts";

type SettingsGroupId = "font" | "textPresets" | "colourPresets" | "targetWatch" | "background" | "circumference" | "grid"
    | "alignment" | "elementFont" | "textMetrics";
/** Keep scene constraints separate from browser-only guide visibility. */
export function WatchEditor({ initialScene }: { initialScene: Scene }) {
    const [theme, setTheme] = useState<"light" | "dark">("light");
    const [page, setPage] = useState<"editor" | "designs" | "drafts">("editor");
    const editor = useRef<HTMLDivElement>(null);
    const { scene, getSnapshot, setScene, grid, setGrid, documentId, layout, setLayout, setDocument, recoverDocument, savedDesignId, savedRevision, markSaved, replaceInitialScene, importDocument, revision, canUndo, canRedo, navigate, newDocument, hasUnsavedChanges } = useEditorHistory(initialScene);
    const document = useMemo(() => ({ scene, grid, layout }), [scene, grid, layout]);
    const presets = useStylePresetChanges({ scene, revision, getSnapshot, setScene });
    const [swapPreview, setSwapPreview] = useState<{ revision: number; choice: WatchSwapPreview }>();
    const currentSwapPreview = swapPreview?.revision === revision && scene.elements.some(({ id, watchOptions }) =>
        id === swapPreview.choice.anchorId && watchOptions?.[swapPreview.choice.kind ?? "swaps"]?.includes(swapPreview.choice.choiceId))
        ? swapPreview.choice : undefined;
    const [colourPreview, setColourPreview] = useState<{ revision: number; choices: WatchColourPreview }>();
    const currentColourPreview = useMemo(() => {
        if (colourPreview?.revision !== revision) return;
        const available = new Map([
            ["background", scene.watchBackgrounds] as const,
            ...(scene.colourPresets ?? []).map((preset) => ["style:" + preset.id, preset.watchColours] as const),
        ]);
        const choices = Object.entries(colourPreview.choices).filter(([target, name]) =>
            available.get(target)?.some((choice) => choice.name === name));
        return choices.length ? Object.fromEntries(choices) : undefined;
    }, [colourPreview, revision, scene.colourPresets, scene.watchBackgrounds]);
    function previewColour(target: string, name: string) {
        const choices = { ...currentColourPreview };
        if (name) choices[target] = name;
        else delete choices[target];
        setColourPreview({ revision, choices });
    }
    const [fontsReady, setFontsReady] = useState(false);
    const [fontError, setFontError] = useState<string>();
    const [saveFeedback, setSaveFeedback] = useState<{ revision: number; savedRevision: string; name: string }>();
    const [resume] = useState(activeSavedDesign);
    const [resumeError, setResumeError] = useState("");
    useEffect(() => {
        if (fontsReady) return;
        const controller = new AbortController();
        async function start() {
            if (resume) {
                try {
                    const prepared = await prepareDesign(serialiseDesign(resume.document), controller.signal);
                    if (controller.signal.aborted) return;
                    importDocument({ ...prepared, savedDesignId: resume.id, savedRevision: resume.revision }, true);
                    setFontsReady(true);
                    return;
                } catch (failure) {
                    if (controller.signal.aborted) return;
                    setResumeError(failure instanceof Error ? failure.message : "The last saved design could not be opened.");
                }
            }
            const mapped = await refreshFonts(scene, controller.signal);
            if (controller.signal.aborted) return;
            replaceInitialScene(mapped.scene);
            setFontsReady(true);
        }
        void start().catch((failure) => {
            if (controller.signal.aborted) return;
            setFontError(failure instanceof Error ? failure.message : "The fonts could not be prepared.");
            setFontsReady(true);
        });
        return () => controller.abort();
    }, [scene, fontsReady, replaceInitialScene, resume, importDocument]);
    useLayoutEffect(() => {
        if (fontsReady) rememberActiveDesign(savedDesignId);
    }, [fontsReady, savedDesignId]);
    const { layout: sidebarLayout, mounts: paneMounts, heights: dockHeights, grip: paneGrip, message: dockMessage,
        attachLeft, attachRight } = useSidebarDock();
    const [documentExpanded, setDocumentExpanded] = useState(true);
    const [sidebarView, setSidebarView] = useState<"all" | "elements" | "styles" | "canvas" | "watch-settings">("all");
    const [settingsOpen, setSettingsOpen] = useState<Partial<Record<SettingsGroupId, boolean>>>({ grid: false, alignment: false, elementFont: false });
    const [layersExpanded, setLayersExpanded] = useState(true);
    const [inspectorExpanded, setInspectorExpanded] = useState(true);
    const [layersView, setLayersView] = useState<LayersView>("All");
    const [collapsedLayers, setCollapsedLayers] = useState<CollapsedLayers>({ Grid: true });
    const [inspectorView, setInspectorView] = useState<"all" | "selection" | "group">("all");
    const [groupArrangementOptions, setGroupArrangementOptions] = useState<GroupArrangementOptions>({
        axis: "row", gap: 0,
    });
    const [showCircumference, setShowCircumference] = useState(true);
    const [showGuideLines, setShowGuideLines] = useState(false);
    const [outlineMode, setOutlineMode] = useState<"all" | "selected" | "off">("selected");
    const [selection, setSelection] = useState<string[]>(initialScene.elements[0] ? [initialScene.elements[0].id] : []);
    const selectedIds = useMemo(() => selection.filter((id) => scene.elements.some((element) => element.id === id)), [selection, scene.elements]);
    const selectedId = selectedIds.length === 1 ? selectedIds[0] : undefined;
    const selectedMovementLayout = useMemo(() => movementLayout(layout, selectedIds), [layout, selectedIds]);
    const selectedGroup = layout?.groups.find((group) => selectedIds.length > 0 && selectedIds.every((id) => group.elementIds.includes(id)));
    const [snapEnabled, setSnapEnabled] = useState(false);
    const [snapToGrid, setSnapToGrid] = useState(true);
    const [snapToGuides, setSnapToGuides] = useState(true);
    const [snapToElements, setSnapToElements] = useState(true);
    const [snapGridToElements, setSnapGridToElements] = useState(true);
    const [gridSelectionEnabled, setGridSelectionEnabled] = useState(true);
    const [selectedGridLineIds, setSelectedGridLines] = useState<string[]>([]);
    const [gridAreaSelection, setGridAreaSelection] = useState<{ areas: GridArea[]; grid: typeof grid; documentId: number; size: number; inset: number }>();
    const setSelectedId = useCallback((id: string | undefined, additive = false) => {
        setSelection((current) => selectionWithGroups(current, id, additive, layout));
        setSelectedGridLines([]);
        setGridAreaSelection(undefined);
    }, [layout]);
    const setSelectedMember = useCallback((id: string | undefined, additive = false) => {
        setSelection((current) => selectElement(current, id, additive));
        setSelectedGridLines([]);
        setGridAreaSelection(undefined);
    }, []);
    const setSelectedGridLineId = useCallback((id: string | undefined, additive = false) => {
        if (id) setInspectorView((view) => view === "group" ? "selection" : view);
        setSelectedGridLines((current) => id === undefined ? [] : additive
            ? current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
            : current.includes(id) ? current : [id]);
        setSelection([]);
    }, []);
    function inspectGroup() {
        setInspectorView("group");
        requestAnimationFrame(() => {
            const field = editor.current?.querySelector<HTMLInputElement>('#inspector-group input[type="text"]');
            (field ?? editor.current?.querySelector<HTMLElement>('#inspector-group summary'))?.focus();
            field?.select();
        });
    }
    function inspectSelection(ids: string[]) {
        setSelection(ids);
        setSelectedGridLines([]);
        setGridAreaSelection(undefined);
        setInspectorView("selection");
        requestAnimationFrame(() => editor.current?.querySelector<HTMLElement>('#inspector-selection h2, #inspector-selection summary')?.focus());
    }
    function clearSelection() {
        setGridAreaSelection(undefined);
        setSelection([]);
        setSelectedGridLines([]);
    }
    const canAddLine = fontsReady && !fontError && Object.keys(grid.edits ?? {}).length < 256;
    function addGuide(axis: LinearGridAxis) {
        if (!canAddLine) return;
        const added = addGridLine(grid, axis);
        setGrid(added.grid);
        setLayersView((view) => view === "Elements" ? "Grid" : view);
        setCollapsedLayers((current) => current.Grid ? { ...current, Grid: false } : current);
        setInspectorView((view) => view === "group" ? "selection" : view);
        setGridSelectionEnabled(true);
        setSelection([]);
        setSelectedGridLines([added.id]);
    }
    const [uploads, setUploads] = useState<UploadedFont[]>([]);
    const rememberFont = (font: UploadedFont) => setUploads((current) => [...current.filter((item) => item.id !== font.id), font]);
    const selected = scene.elements.find((element) => element.id === selectedId);
    const inspected = selectedIds.flatMap((id) => scene.elements.find((element) => element.id === id) ?? []);
    const primary = inspected[0];
    const multi = inspected.length > 1;
    const editIds = multi ? selectedIds : undefined;
    const editKey = selectedIds.join("|");
    const setInspected = useCallback((ids: string[]) => {
        setSelection(ids);
        setSelectedGridLines([]);
        setGridAreaSelection(undefined);
    }, []);
    const setInspectedScene = useCallback((update: SetStateAction<Scene>) => setDocument((current) => {
        if (current.scene !== scene || current.layout !== layout) return current;
        return { ...current, scene: typeof update === "function" ? update(current.scene) : update };
    }), [scene, layout, setDocument]);
    const setInspectedLayout = useCallback((next: typeof layout) => setDocument((current) =>
        current.scene === scene && current.layout === layout ? { ...current, layout: next } : current
    ), [scene, layout, setDocument]);
    const selectionLocked = isSelectionLocked(selectedIds, layout);
    const [elementAction, setElementAction] = useState<{ kind: "copy" | "delete"; revision: number; ids: string[]; scene: Scene; layout: typeof layout }>();
    const [selectionError, setSelectionError] = useState<{ revision: number; selection: string[]; guides: string[]; message: string }>();
    const pendingElementAction = elementAction?.revision === revision && elementAction.ids === selectedIds
        && elementAction.scene === scene && elementAction.layout === layout ? elementAction : undefined;
    const actionError = selectionError?.revision === revision && selectionError.selection === selection
        && selectionError.guides === selectedGridLineIds ? selectionError.message : undefined;
    function startElementAction(kind: "copy" | "delete") {
        if (pendingElementAction || !selectedIds.length || (kind === "delete" && selectionLocked)) return;
        setSelectionError(undefined);
        setElementAction({ kind, revision, ids: selectedIds, scene, layout });
    }
    const restoreEditorFocus = useCallback(() => {
        requestAnimationFrame(() => {
            const root = editor.current;
            if (root && root.ownerDocument.activeElement === root.ownerDocument.body) root.focus({ preventScroll: true });
        });
    }, []);
    useEffect(() => {
        if (page !== "editor" || !pendingElementAction) return;
        const { kind, ids } = pendingElementAction;
        const controller = new AbortController();
        const update = kind === "copy" ? copyElement : deleteElement;
        void stageSelectionEdit(scene, ids, async (working, id, signal) => (await update(working, id, signal)).scene, controller.signal)
            .then((next) => {
                if (controller.signal.aborted) return;
                const index = scene.elements.findIndex((element) => ids.includes(element.id));
                const neighbour = next.elements[Math.min(index, next.elements.length - 1)];
                const selected = kind === "copy"
                    ? next.elements.filter((element) => !scene.elements.some((original) => original.id === element.id)).map((element) => element.id)
                    : neighbour ? [neighbour.id] : [];
                setInspectedScene(next);
                setInspected(selected);
                setElementAction(undefined);
                if (kind === "delete") restoreEditorFocus();
            }).catch((failure) => {
                if (controller.signal.aborted) return;
                setElementAction(undefined);
                setSelectionError({ revision, selection, guides: selectedGridLineIds, message: failure instanceof Error ? failure.message : "The selected elements could not be changed." });
            });
        return () => controller.abort();
    }, [page, pendingElementAction, scene, revision, selection, selectedGridLineIds, setInspectedScene, setInspected, restoreEditorFocus]);
    const size = devices[scene.device];
    const inset = scene.edgeInset ?? 0;
    const maxInset = maxEdgeClearance(scene);
    const edgeClearance = { min: 0, max: maxInset, value: inset, disabled: maxInset === 0 };
    const changeEdgeClearance = (value: number) => setScene((current) => ({ ...current, edgeInset: value }));
    const guides = useMemo(() => gridLines(size, inset, { ...grid, visible: true })
        .map((line) => guidePosition(size, inset, grid, line)), [size, inset, grid]);
    const guideIds = new Set(guides.map((guide) => guide.id));
    const canSelectGridArea = gridSelectionEnabled && (grid.visible || guides.length === 0);
    function selectGuideFromLayers(id: string, additive: boolean) {
        if (!grid.visible) setGrid({ ...grid, visible: true });
        setGridSelectionEnabled(true);
        setSelectedGridLineId(id, additive && grid.visible && gridSelectionEnabled);
    }
    // Track the same boundaries through guide edits. Forget a vanished selection before
    // a later edit can create an unrelated area in its former position.
    if (gridAreaSelection && (gridAreaSelection.grid !== grid || gridAreaSelection.size !== size
        || gridAreaSelection.inset !== inset || gridAreaSelection.documentId !== documentId)) {
        const areas = canSelectGridArea && gridAreaSelection.documentId === documentId
            ? refreshGridAreaSelection(size, inset, grid, gridAreaSelection.areas) : undefined;
        setGridAreaSelection(areas ? { areas, grid, documentId, size, inset } : undefined);
    }
    const selectedGridAreas = canSelectGridArea ? gridAreaSelection?.areas : undefined;
    const areaCollection = useMemo(() => mergeGridAreas(size, inset, selectedGridAreas ?? []), [size, inset, selectedGridAreas]);
    function selectGridArea(area: GridArea, additive = false) {
        const areas = additive && !area.parentArea && !selectedGridAreas?.some((item) => item.parentArea)
            ? toggleGridArea(selectedGridAreas ?? [], area, true) : [...(area.members ?? [area])];
        if (areas.length) setInspectorView((view) => view === "group" ? "selection" : view);
        setSelectedId(undefined);
        setGridAreaSelection(areas.length ? { areas, grid, documentId, size, inset } : undefined);
    }
    const selectedGridLines = gridSelectionEnabled && grid.visible ? selectedGridLineIds.filter((id) => guideIds.has(id)) : [];
    function deleteGridSelection() {
        if (!selectedGridLines.length) return;
        setSelectionError(undefined);
        try {
            setGrid(selectedGridLines.reduce((next, id) => editGridLine(size, inset, next, id, null), grid));
            setSelectedGridLines([]);
            restoreEditorFocus();
        } catch (failure) {
            setSelectionError({ revision, selection, guides: selectedGridLineIds, message: failure instanceof Error ? failure.message : "The selected grid lines could not be deleted." });
        }
    }
    const selectionTab = selectedGridLines.length ? "Selected grid lines" : selectedGridAreas?.length ? "Selected area"
        : selectedIds.length === 1 ? "Selected element" : "Selected elements";
    const areaSelectionTip = areaCollection.area?.parentArea
        ? "Select a subdivision cell to edit it. Use Select parent area to go back."
        : selectedGridAreas?.length ? "Click a subdivision cell to edit it. Shift-click neighbouring grid areas to combine them." : undefined;
    const draftRecovery = useDraftRecovery({
        document, savedDesignId, savedRevision, dirty: hasUnsavedChanges, ready: fontsReady && !fontError, revision, open: page === "drafts",
        onRestore: (recovered) => {
            recoverDocument(recovered);
            clearSelection();
            setPage("editor");
            requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
        },
    });
    function showPage(next: typeof page) {
        if (page === "drafts" && next !== page) draftRecovery.cancel();
        if (page !== next) {
            setElementAction(undefined);
            setSwapPreview(undefined);
        }
        setPage(next);
    }
    function returnToEditor(from: "designs" | "drafts") {
        showPage("editor");
        requestAnimationFrame(() => editor.current?.querySelector<HTMLButtonElement>(`[data-browse-${from}]`)?.focus());
    }
    function disclosure(group: SettingsGroupId): DisclosureState {
        return {
            open: settingsOpen[group] ?? true,
            onToggle: (event) => {
                const { open } = event.currentTarget;
                setSettingsOpen((current) => (current[group] ?? true) === open ? current : { ...current, [group]: open });
            },
        };
    }
    const expandedPanes = { document: documentExpanded, layers: layersExpanded, inspector: inspectorExpanded };
    const layersPosition = panePosition(sidebarLayout, "layers");
    const layersSide = sidebarLayout[layersPosition.side];
    const hasLayersPeer = layersSide.some((pane) => pane !== "layers" && expandedPanes[pane]);
    const layersResizeEdge = !hasLayersPeer ? undefined
        : layersSide.slice(layersPosition.index + 1).some((pane) => expandedPanes[pane]) ? "bottom" : "top";
    const layersReservedHeight = layersSide.reduce((height, pane) =>
        height + (pane === "layers" ? 0 : expandedPanes[pane] ? 130 : 42), 0);
    const savedName = saveFeedback?.revision === revision && saveFeedback.savedRevision === savedRevision && !hasUnsavedChanges
        ? saveFeedback.name : undefined;
    const documentNotice = revision === 0 ? resumeError : "";
    const themeControl = <ThemeToggle theme={theme} onToggle={() => setTheme((current) => current === "light" ? "dark" : "light")} />;

    return (
        <div ref={editor} className="watch-editor" data-theme={theme} data-page={page} tabIndex={-1}
            onKeyDown={(event) => {
                if (page !== "editor") return;
                const editing = event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]");
                if (!editing && (event.metaKey || event.ctrlKey) && !event.altKey &&
                    (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y")) {
                    event.preventDefault();
                    if (fontsReady) navigate(event.shiftKey || event.key.toLowerCase() === "y" ? "redo" : "undo");
                    return;
                }
                if (event.key === "Delete" || event.key === "Backspace") {
                    if (event.defaultPrevented || editing || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey
                        || (event.target instanceof Element && event.target.closest("dialog, :popover-open, [data-preview='true']"))
                        || !fontsReady || fontError) return;
                    if (!selectedGridLines.length && !selectedIds.length && !selectedGridAreas?.length) return;
                    event.preventDefault();
                    if (event.repeat) return;
                    if (selectedGridLines.length) deleteGridSelection();
                    else if (selectedIds.length) startElementAction("delete");
                    else setGridAreaSelection(undefined);
                    return;
                }
                if (event.key !== "Escape") return;
                if (event.currentTarget.querySelector(":popover-open")) return;
                event.preventDefault();
                clearSelection();
                event.currentTarget.focus({ preventScroll: true });
            }}
            onPointerDown={(event) => {
                if (page !== "editor" || event.button !== 0 || !(event.target instanceof Element)) return;
                if (event.target.closest(".watch-sidebar, [data-element-id], [data-grid-id], [popover], button, input, select, textarea, label, a, summary, [contenteditable], [role='button']")) return;
                clearSelection();
                event.currentTarget.focus({ preventScroll: true });
            }}>
            <aside className={page === "editor" ? "watch-sidebar" : "watch-sidebar design-navigation"} aria-label={page === "editor" ? "Left sidebar" : "Design navigation"}>
                <header className="editor-toolbar sidebar-header">
                    <DesignFilePanel scene={scene} grid={grid} layout={layout} disabled={!fontsReady || !!fontError}
                        savedDesignId={savedDesignId} savedRevision={savedRevision} hasUnsavedChanges={hasUnsavedChanges} page={page}
                        onNew={() => { newDocument(); clearSelection(); showPage("editor"); }}
                        onSaved={(id, name, token) => { markSaved(id, name, token); setSaveFeedback({ revision, savedRevision: token, name }); showPage("editor"); }}
                        onBrowse={() => showPage("designs")} onBrowseDrafts={() => showPage("drafts")} />
                    {themeControl}
                </header>
                {page !== "editor" && <button type="button" className="collection-back" onClick={() => returnToEditor(page)}>Back to editor</button>}
                <div className="sidebar-dock" ref={attachLeft} data-sidebar-side="left" hidden={page !== "editor"} />
            </aside>
            <WatchWorkspace
                hidden={page !== "editor"}
                scene={scene}
                layout={layout}
                swapPreview={currentSwapPreview}
                colourPreview={currentColourPreview}
                editRevision={revision}
                fileActions={<>
                    <DesignFileActions {...document} revision={revision} disabled={!fontsReady || !!fontError}
                        onImport={(document) => { draftRecovery.switchDocument(hasUnsavedChanges ? { document } : undefined); importDocument(document); clearSelection(); }} />
                    <SendToWatch device={scene.device} captureDesign={presets.captureDesign} disabled={!fontsReady || !!fontError} onChooseTarget={() => {
                        setDocumentExpanded(true);
                        setSidebarView("canvas");
                        setSwapPreview(undefined);
                        setSettingsOpen((current) => ({ ...current, targetWatch: true }));
                        requestAnimationFrame(() => editor.current?.querySelector<HTMLSelectElement>(
                            '#sidebar-canvas select[name="target-watch"]',
                        )?.focus());
                    }} />
                    <GarminExportButton scene={scene} captureDesign={presets.captureDesign} disabled={!fontsReady || !!fontError} />
                </>}
                onToggleSnapping={() => setSnapEnabled((enabled) => !enabled)}
                canvasSettings={{
                    showGrid: grid.visible, onShowGridChange: (visible) => setGrid({ ...grid, visible }),
                    showGuideLines, onShowGuideLinesChange: setShowGuideLines,
                    snapToGrid, onSnapToGridChange: setSnapToGrid,
                    snapToGuides, onSnapToGuidesChange: setSnapToGuides,
                    snapToElements, onSnapToElementsChange: setSnapToElements,
                    snapGridToElements, onSnapGridToElementsChange: setSnapGridToElements,
                    outlineMode, onOutlineModeChange: setOutlineMode,
                }}
                canAddLine={canAddLine}
                onAddLine={addGuide}
                gridSelectionEnabled={gridSelectionEnabled}
                onToggleGridSelection={() => {
                    setGridSelectionEnabled((enabled) => !enabled);
                    setSelectedGridLines([]);
                    setGridAreaSelection(undefined);
                }}
                showCircumference={showCircumference}
                showGuideLines={showGuideLines}
                outlineMode={outlineMode}
                grid={grid}
                selectedGridLineIds={selectedGridLines}
                selectedGridArea={areaCollection.area}
                selectedGridAreas={selectedGridAreas}
                onSelectGridArea={canSelectGridArea ? selectGridArea : undefined}
                onSelectGridLine={gridSelectionEnabled ? setSelectedGridLineId : undefined}
                onChangeGrid={gridSelectionEnabled ? setGrid : undefined}
                snapEnabled={snapEnabled}
                snapToGrid={snapToGrid}
                snapToGuides={snapToGuides}
                snapToElements={snapToElements}
                snapGridToElements={snapGridToElements}
                selectedElementId={selectedId}
                selectedElementIds={selectedIds}
                canUndo={canUndo && fontsReady}
                canRedo={canRedo && fontsReady}
                onUndo={() => navigate("undo")}
                onRedo={() => navigate("redo")}
                onSelectElement={setSelectedId}
                onMoveSelection={fontsReady ? (base, moved) => setDocument((current) =>
                    current.scene === base && current.layout === layout ? { ...current, scene: moved } : current) : undefined}
            />
            {page === "designs" && <SavedDesignsPage onBack={() => returnToEditor("designs")}
                onOpen={(document, id, token) => {
                    draftRecovery.switchDocument();
                    importDocument({ ...document, savedDesignId: id, savedRevision: token }); clearSelection(); setPage("editor");
                    requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
                }} />}
            {page === "drafts" && <DraftsPage drafts={draftRecovery} ready={fontsReady && !fontError} />}
            <aside className="watch-sidebar element-sidebar" data-collapsed={!sidebarLayout.right.some((pane) => expandedPanes[pane])}
                aria-label="Right sidebar" hidden={page !== "editor"}>
                <div className="sidebar-dock" ref={attachRight} data-sidebar-side="right" />
            </aside>
            {createPortal(<>
                <header className="editor-toolbar document-pane-header" hidden={page !== "editor"}>
                    <div className="sidebar-pane-heading">
                        <SidebarPaneGrip pane="document" {...paneGrip("document")} />
                        <h2 className="sidebar-pane-title">
                            <button type="button" className="sidebar-disclosure" aria-expanded={documentExpanded}
                                aria-controls="document-tabs document-settings" onClick={() => setDocumentExpanded((open) => !open)}>Document</button>
                        </h2>
                    </div>
                    <div id="document-tabs" hidden={!documentExpanded}>
                        <SidebarViewFilter id="document" label="Document" active={sidebarView} onChange={(view) => {
                            setSidebarView(view);
                            setSwapPreview(undefined);
                        }} views={[
                            { value: "all", text: "All" }, { value: "elements", text: "Elements" },
                            { value: "styles", text: "Styles", tooltip: "Set a shared look with fonts and reusable presets." },
                            { value: "canvas", text: "Canvas" },
                            { value: "watch-settings", text: "On-watch settings" },
                        ]} />
                    </div>
                </header>
                {page === "editor" && (savedName || documentNotice || draftRecovery.storageError) && <div className="document-notices">
                    {savedName && <p className="typography-status" role="status">Saved {savedName} to your designs.</p>}
                    {documentNotice && <p className="typography-status" role="alert">{documentNotice}</p>}
                    {draftRecovery.storageError && <p className="typography-status" role="alert">{draftRecovery.storageError}</p>}
                </div>}
                <div className="sidebar-scroll" id="document-settings" key={revision} hidden={page !== "editor" || !documentExpanded} inert={!fontsReady || page !== "editor"}>
                    {!fontsReady && <p className="typography-status" role="status">Preparing fonts…</p>}
                    {fontError && <>
                        <p className="typography-status" role="alert">{fontError}</p>
                        <button type="button" className="font-upload" onClick={() => {
                            setFontError(undefined);
                            setFontsReady(false);
                        }}>Retry fonts</button>
                    </>}
                    <SidebarViewSection title="Elements" showHeading={sidebarView === "all"}
                        hidden={sidebarView !== "all" && sidebarView !== "elements"}>
                        <div id="sidebar-elements">
                            <LibraryPanel scene={scene} onSelect={setSelectedId} onSceneChange={setScene} />
                        </div>
                    </SidebarViewSection>
                    <SidebarViewSection title="Styles" showHeading={sidebarView === "all"} initiallyOpen={false}
                        hidden={sidebarView !== "all" && sidebarView !== "styles"}>
                        <div id="sidebar-styles">
                            <SettingsGroup title="Watch font" {...disclosure("font")}>
                                <WatchFontPanel scene={scene} onSceneChange={setScene} uploads={uploads} onUpload={rememberFont} />
                            </SettingsGroup>
                            <SettingsGroup title="Text presets" {...disclosure("textPresets")}>
                                <TextPresetsPanel scene={scene} elementId={selectedId} changes={presets.text} />
                            </SettingsGroup>
                            <SettingsGroup title="Colour presets" {...disclosure("colourPresets")}>
                                <ColourPresetsPanel scene={scene} elementId={selectedId} changes={presets.colour} />
                            </SettingsGroup>
                        </div>
                    </SidebarViewSection>
                    <SidebarViewSection title="Canvas" showHeading={sidebarView === "all"} initiallyOpen={false}
                        hidden={sidebarView !== "all" && sidebarView !== "canvas"}>
                        <div id="sidebar-canvas">
                            <SettingsGroup title="Target watch" {...disclosure("targetWatch")}>
                                <TargetWatchPanel document={document} onChange={(next) => { setDocument(next); clearSelection(); }} />
                            </SettingsGroup>
                            <SettingsGroup title="Watch background" {...disclosure("background")}>
                                <WatchBackgroundPanel scene={scene} onSceneChange={setScene} />
                            </SettingsGroup>
                            <SettingsGroup title="Circumference" {...disclosure("circumference")}>
                                <div className="control-heading">
                                    <label htmlFor="edge-inset">Edge clearance</label>
                                    <SliderValue label="Edge clearance" {...edgeClearance} onChange={changeEdgeClearance} />
                                </div>
                                <input
                                    id="edge-inset"
                                    type="range"
                                    {...edgeClearance}
                                    step={1}
                                    onChange={(event) => changeEdgeClearance(event.currentTarget.valueAsNumber)}
                                    aria-describedby="canvas-dimensions"
                                    data-tooltip="The clearance limit keeps existing layers inside the usable circumference."
                                />
                                <label className="guide-toggle">
                                    <input
                                        type="checkbox"
                                        checked={showCircumference}
                                        onChange={(event) => setShowCircumference(event.target.checked)}
                                    />
                                    Show circumference guide
                                </label>
                            </SettingsGroup>
                            <SettingsGroup title="Grid" {...disclosure("grid")}>
                                <GridSettingsPanel grid={grid} size={size} inset={inset} onChange={setGrid} canAddLine={canAddLine} onAddLine={addGuide} />
                            </SettingsGroup>
                        </div>
                    </SidebarViewSection>
                    <SidebarViewSection title="On-watch settings" showHeading={sidebarView === "all"} initiallyOpen={false}
                        hidden={sidebarView !== "all" && sidebarView !== "watch-settings"}>
                        <div id="sidebar-watch-settings">
                            <WatchSettingsPanel scene={scene} getSnapshot={getSnapshot} onSceneChange={setScene} swapPreview={currentSwapPreview}
                                colourPreview={currentColourPreview} onColourPreviewChange={previewColour}
                                onSwapPreviewChange={(choice) => setSwapPreview(choice ? { revision, choice } : undefined)} />
                        </div>
                    </SidebarViewSection>
                </div>
            </>, paneMounts.document)}
            {createPortal(
                <div className="layers-sidebar-section" data-fill={layersExpanded && !hasLayersPeer} inert={!fontsReady || page !== "editor"}>
                    <LayersSection expanded={layersExpanded} onToggle={() => setLayersExpanded((open) => !open)}
                        resizeEdge={layersResizeEdge} dockHeight={dockHeights[layersPosition.side]} reservedHeight={layersReservedHeight}
                        grip={<SidebarPaneGrip pane="layers" {...paneGrip("layers")} />}
                        view={layersView} onViewChange={setLayersView} collapsed={collapsedLayers} setCollapsed={setCollapsedLayers}
                        elements={(search) => <ElementsPanel key={revision} search={search} scene={scene} layout={layout} onLayoutChange={setLayout} selectedId={selectedId}
                            selectedIds={selectedIds} onSelect={setSelectedMember} onSelectGroup={inspectSelection} onSceneChange={setScene} />}
                        guides={(search) => <GuideLayers search={search} guides={guides} selectedIds={selectedGridLines} onSelect={selectGuideFromLayers} />} />
                </div>,
                paneMounts.layers,
            )}
            {createPortal(<>
                <header className="editor-toolbar inspector-header">
                    <div className="sidebar-pane-heading">
                        <SidebarPaneGrip pane="inspector" {...paneGrip("inspector")} />
                        <h2 className="sidebar-pane-title">
                            <button type="button" className="sidebar-disclosure" aria-expanded={inspectorExpanded}
                                aria-controls="inspector-body inspector-tabs" onClick={() => setInspectorExpanded((open) => !open)}>Inspector</button>
                        </h2>
                    </div>
                    <div id="inspector-tabs" hidden={!inspectorExpanded} inert={!fontsReady}>
                        <SidebarViewFilter id="inspector" label="Inspector" active={inspectorView} onChange={setInspectorView} views={[
                            { value: "all", text: "All" },
                            { value: "selection", text: selectionTab, tooltip: areaSelectionTip },
                            { value: "group", text: "Group" },
                        ]} />
                    </div>
                </header>
                <div className="sidebar-pane-body sidebar-scroll" id="inspector-body" hidden={!inspectorExpanded}
                    inert={!fontsReady || page !== "editor"}>
                    <SidebarViewSection title={selectionTab} showHeading={inspectorView === "all"} tooltip={areaSelectionTip}
                        hidden={inspectorView === "group"}>
                        <div id="inspector-selection" key={selectedGridAreas?.length ? `area-${documentId}` : `selection-${revision}`}>
                            {primary && <ElementActionsPanel scene={scene} layout={layout} ids={selectedIds} key={`actions-${editKey}`}
                                onLayoutChange={setInspectedLayout} onSceneChange={setInspectedScene}
                                busy={!!pendingElementAction} onAction={startElementAction}
                                label={multi ? (selectedGroup?.elementIds.length === selectedIds.length ? selectedGroup.name : `${selectedIds.length} elements`)
                                    : elementLabel(scene, primary.id)}
                                groupAction={multi ? selectedGroup ? "Group settings" : "Group…" : undefined} onManageGroup={inspectGroup} />}
                            {multi && <LayoutPanel key={`layout:${editKey}`} scene={scene} layout={layout} ids={selectedIds}
                                group={selectedGroup} options={groupArrangementOptions} onOptionsChange={setGroupArrangementOptions}
                                onDocumentChange={setDocument} />}
                            {selectedGroup && selectedIds.length < selectedGroup.elementIds.length && <div className="group-context">
                                <span data-tooltip={selectedGroup.name}>{selectedGroup.name}</span>
                                <button type="button" data-tooltip={`Select all ${selectedGroup.elementIds.length} group members`}
                                    onClick={() => inspectSelection(selectedGroup.elementIds)}>Select group</button>
                            </div>}
                            {selectedIds.length > 1 && <BatchBoxPanel layout={layout} key={`box-${editKey}`} scene={scene} ids={selectedIds} onDocumentChange={setDocument} />}
                            {!!selectedGridAreas?.length && <GridAreaPanel layout={layout} scene={scene} grid={grid} onGridChange={setGrid} revision={revision} area={areaCollection.area} areas={selectedGridAreas}
                                selectionError={areaCollection.error} onDocumentChange={setDocument} onSelect={setSelectedId}
                                onSelectParent={areaCollection.area?.parentArea ? () => {
                                    const parent = areaCollection.area?.parentArea;
                                    if (parent) selectGridArea(parent);
                                } : undefined} />}
                            {selectedGridLines.length > 0 && <GridLinePanel key={selectedGridLines.join("|")} size={size} inset={inset} grid={grid}
                                selectedIds={selectedGridLines} onChange={setGrid} onSelect={setSelectedGridLines} onDelete={deleteGridSelection} />}
                            {primary && <ActivitySettingsPanel key={`activity-${editKey}`} layout={layout} scene={scene} elementId={primary.id}
                                elementIds={editIds} onSceneChange={multi ? setInspectedScene : setScene} onSelect={setSelectedId} onSelectElements={setInspected} />}
                            {selected && <ElementBoxPanel layout={selectedMovementLayout} key={selected.id}
                                scene={scene} elementId={selected.id} onSceneChange={setScene} />}
                            {primary && inspected.every((element) => element.source === "label") && <TextLabelPanel key={`text-${editKey}`}
                                scene={scene} elementId={primary.id} elementIds={editIds} onSceneChange={multi ? setInspectedScene : setScene} />}
                            {primary && inspected.every((element) => isEditableTextSource(element.source)) && <>
                                {inspected.every((element) => element.source === "divider")
                                    ? <DividerPanel key={`divider-${editKey}`} scene={scene} elementId={primary.id} elementIds={editIds} onSceneChange={multi ? setInspectedScene : setScene} />
                                    : inspected.every((element) => isDateSource(element.source))
                                        ? <DateDisplayPanel key={`date-${editKey}`} scene={scene} elementId={primary.id} elementIds={editIds} onSceneChange={multi ? setInspectedScene : setScene} />
                                        : inspected.every((element) => isClockSource(element.source))
                                            ? <ClockDisplayPanel key={`display-${editKey}`} scene={scene} elementId={primary.id} elementIds={editIds} onSceneChange={multi ? setInspectedScene : setScene} />
                                            : null}
                                {inspected.every((element) => element.source !== "secondsRing") && <TypographyPanel
                                    key={multi ? `typography-${editKey}` : `typography-${editKey}-${inheritsFont(primary)}-${primary.typography?.family ?? scene.fontFamily}-${primary.textPresetId ?? "custom"}`}
                                    scene={scene} elementId={primary.id} elementIds={editIds} onSceneChange={multi ? setInspectedScene : setScene} uploads={uploads} onUpload={rememberFont}
                                    sections={{ alignment: disclosure("alignment"), font: disclosure("elementFont"), metrics: disclosure("textMetrics") }} />}
                            </>}
                            {primary && <ElementColourPanel key={`colours-${editKey}`} scene={scene} elementId={primary.id} elementIds={editIds}
                                onSceneChange={multi ? setInspectedScene : setScene} />}
                            {actionError && <p className="typography-status" role="alert">{actionError}</p>}
                            {selectedIds.length === 0 && selectedGridLines.length === 0 && !selectedGridAreas?.length && <div className="selection-empty"><h2 className="help-tooltip-label">No selection
                                <HelpTooltip label="About selecting an element" text="Select an element on the canvas or in the Layers list to adjust its appearance and position." />
                            </h2></div>}
                        </div>
                    </SidebarViewSection>
                    <SidebarViewSection title="Group" showHeading={inspectorView === "all"} initiallyOpen={false}
                        hidden={inspectorView === "selection"}>
                        <div id="inspector-group" key={`group-${revision}`}>
                            {inspectorView === "group" && selectedIds.length > 0 && <button type="button" className="group-back"
                                onClick={() => inspectSelection(selectedIds)}>‹ Back to selection</button>}
                            {selectedIds.length > 0
                                ? <GroupPanel key={selectedGroup?.id ?? `selection:${selectedIds.join("|")}`} scene={scene} layout={layout} ids={selectedIds} onDocumentChange={setDocument}
                                    group={selectedGroup} onSelect={inspectSelection} />
                                : <div className="selection-empty"><h2>No elements selected</h2></div>}
                        </div>
                    </SidebarViewSection>
                </div>
            </>, paneMounts.inspector)}
            <p className="layers-announcement" role="status">{dockMessage}</p>
            <EditorTooltips editor={editor} />
        </div>
    );
}
