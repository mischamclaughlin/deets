import { SettingsGroup } from "./SettingsGroup.tsx";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { DividerSymbol, Scene } from "../../shared/scene.ts";
import { setDividerSymbol } from "./api.ts";
import { stageSelectionEdit } from "./selection-edit.ts";

const symbols: Array<{ symbol: DividerSymbol; name: string }> = [
    { symbol: ":", name: "Colon" },
    { symbol: ".", name: "Dot" },
    { symbol: "-", name: "Dash" },
    { symbol: "/", name: "Slash" },
    { symbol: "|", name: "Vertical bar" },
];

export function DividerPanel({ scene, elementId, elementIds, onSceneChange }: {
    scene: Scene;
    elementId: string;
    elementIds?: readonly string[];
    onSceneChange: Dispatch<SetStateAction<Scene>>;
}) {
    const selected = scene.elements.filter((element) => elementIds?.includes(element.id) ?? element.id === elementId);
    const symbol = selected[0]?.dividerSymbol ?? ":";
    const commonSymbol = selected.every((element) => (element.dividerSymbol ?? ":") === symbol) ? symbol : "";
    const [requested, setRequested] = useState<DividerSymbol>();
    const [error, setError] = useState<string>();
    useEffect(() => {
        if (requested === undefined) return;
        const controller = new AbortController();
        void stageSelectionEdit(scene, elementIds ?? [elementId], async (working, id, signal) =>
            (working.elements.find((item) => item.id === id)?.dividerSymbol ?? ":") === requested
                ? working : (await setDividerSymbol(working, id, requested, signal)).scene, controller.signal).then((next) => {
            if (controller.signal.aborted) return;
            onSceneChange((current) => current === scene ? next : current);
            setRequested(undefined);
            setError(undefined);
        }).catch((failure) => {
            if (controller.signal.aborted) return;
            setRequested(undefined);
            setError(failure instanceof Error ? failure.message : "The divider could not change.");
        });
        return () => controller.abort();
    }, [requested, scene, elementId, elementIds, onSceneChange]);
    return <SettingsGroup title="Divider">
        <label className="font-choice">
            Symbol
            <select value={requested ?? commonSymbol} disabled={requested !== undefined}
                onChange={(event) => { setError(undefined); setRequested(event.target.value as DividerSymbol); }}>
                {!commonSymbol && <option value="" disabled>Mixed</option>}
                {symbols.map(({ symbol, name }) => <option key={symbol} value={symbol} aria-label={name}>{symbol}</option>)}
            </select>
        </label>
        {(requested !== undefined || error) && <p className="typography-status" role={error ? "alert" : "status"}>
            {error ?? "Updating divider…"}
        </p>}
    </SettingsGroup>;
}
