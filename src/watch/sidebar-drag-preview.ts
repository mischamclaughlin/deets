/** The preview is a snapshot. The live pane stays in its dock until the drop. */
export function createPaneDragPreview(source: HTMLElement, originX: number, originY: number) {
    const bounds = source.getBoundingClientRect();
    const grabX = originX - bounds.left;
    const grabY = originY - bounds.top;
    const preview = document.createElement("div");
    preview.className = "watch-editor watch-sidebar sidebar-dock sidebar-drag-preview";
    preview.dataset.theme = source.closest<HTMLElement>(".watch-editor")?.dataset.theme ?? "light";
    preview.setAttribute("aria-hidden", "true");
    preview.inert = true;
    preview.style.width = `${bounds.width}px`;
    preview.style.height = `${bounds.height}px`;

    const copy = source.cloneNode(true) as HTMLElement;
    delete copy.dataset.sidebarPane;
    copy.querySelectorAll("[id]").forEach((element) => element.removeAttribute("id"));
    copy.querySelectorAll("dialog[open]").forEach((element) => element.removeAttribute("open"));
    preview.append(copy);
    document.body.append(preview);
    const scrollers = copy.querySelectorAll(".sidebar-scroll, .layers-scroll, .group-members");
    source.querySelectorAll(".sidebar-scroll, .layers-scroll, .group-members").forEach((element, index) => {
        scrollers[index].scrollTop = element.scrollTop;
    });
    source.dataset.sidebarDragging = "";

    return {
        move(x: number, y: number) {
            preview.style.transform = `translate3d(${x - grabX}px, ${y - grabY}px, 0)`;
        },
        dispose() {
            preview.remove();
            delete source.dataset.sidebarDragging;
        },
    };
}
