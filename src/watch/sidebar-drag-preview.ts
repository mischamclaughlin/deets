/** The header follows the pointer while the live pane stays in its dock. */
export function createPaneDragPreview(header: HTMLElement, originX: number, originY: number) {
    const bounds = header.getBoundingClientRect();
    const grabX = originX - bounds.left;
    const grabY = originY - bounds.top;
    const preview = document.createElement("div");
    preview.className = "watch-editor watch-sidebar sidebar-dock sidebar-drag-preview";
    preview.dataset.theme = header.closest<HTMLElement>(".watch-editor")?.dataset.theme ?? "light";
    preview.setAttribute("aria-hidden", "true");
    preview.inert = true;
    preview.style.width = `${bounds.width}px`;

    const copy = header.cloneNode(true) as HTMLElement;
    copy.querySelectorAll("[id]").forEach((element) => element.removeAttribute("id"));
    preview.append(copy);
    document.body.append(preview);
    header.dataset.sidebarDragging = "";

    return {
        height: bounds.height,
        move(x: number, y: number) {
            preview.style.transform = `translate3d(${x - grabX}px, ${y - grabY}px, 0)`;
        },
        dispose() {
            preview.remove();
            delete header.dataset.sidebarDragging;
        },
    };
}
