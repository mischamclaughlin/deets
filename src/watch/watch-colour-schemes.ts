import type { Scene, WatchColourChoice } from "../../shared/scene.ts";

export const watchColourSchemeKey = (name: string) => name.trim().toLowerCase();

export function watchColourSchemes(scene: Scene): ReadonlyMap<string, string> {
    const schemes = new Map<string, string>();
    for (const { name } of (scene.watchBackgrounds ?? []).concat(scene.elements.flatMap(({ watchOptions }) => watchOptions?.colours ?? []))) {
        const key = watchColourSchemeKey(name);
        if (!schemes.has(key)) schemes.set(key, name.trim());
    }
    return schemes;
}

export function renameWatchColourScheme(scene: Scene, key: string, name: string): Scene {
    function rename(choices: WatchColourChoice[]) {
        return choices.map((choice) => watchColourSchemeKey(choice.name) === key ? { ...choice, name } : choice);
    }
    return {
        ...scene,
        ...(scene.watchBackgrounds && { watchBackgrounds: rename(scene.watchBackgrounds) }),
        elements: scene.elements.map((element) => {
            const options = element.watchOptions;
            return options?.colours?.some((choice) => watchColourSchemeKey(choice.name) === key)
                ? { ...element, watchOptions: { ...options, colours: rename(options.colours) } }
                : element;
        }),
    };
}
