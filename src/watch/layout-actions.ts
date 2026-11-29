import type { LayoutAction } from './layout-geometry.ts';

export const layoutActions: readonly { action: LayoutAction; label: string; path: string }[] = [
    { action: 'left', label: 'Align left', path: 'M3 3v18M7 6h12v3H7zM7 15h7v3H7z' },
    { action: 'centreX', label: 'Align horizontal centres', path: 'M12 2v20M4 6h16v3H4zM8 15h8v3H8z' },
    { action: 'right', label: 'Align right', path: 'M21 3v18M5 6h12v3H5zM10 15h7v3h-7z' },
    { action: 'top', label: 'Align top', path: 'M3 3h18M6 7h3v12H6zM15 7h3v7h-3z' },
    { action: 'centreY', label: 'Align vertical centres', path: 'M2 12h20M6 4h3v16H6zM15 8h3v8h-3z' },
    { action: 'bottom', label: 'Align bottom', path: 'M3 21h18M6 5h3v12H6zM15 10h3v7h-3z' },
    { action: 'distributeX', label: 'Distribute horizontally', path: 'M3 4v16M21 4v16M8 8h2v8H8zM14 6h2v12h-2z' },
    { action: 'distributeY', label: 'Distribute vertically', path: 'M4 3h16M4 21h16M8 8h8v2H8zM6 14h12v2H6z' },
];
