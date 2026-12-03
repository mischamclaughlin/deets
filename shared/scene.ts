import { isAdditionalDataSource, type AdditionalDataSource } from "./data-metrics.ts";
import graphGeometry from "./watch-graph-geometry.json" with { type: "json" };

export const devices = {
    epix2pro42mm: 390,
    epix2pro47mm: 416,
    epix2pro51mm: 454,
    fr165m: 390,
} as const;
export type Device = keyof typeof devices;
export type FontKey = "widget" | "date" | "time" | "numeric" | "tall" | `generated:${string}`;
/** Coverage resources used only by mapped drawing operations. */
export type MaskKey = FontKey | `ring:${string}`;
export type ClockSource = "time" | "timeSeconds" | "hours" | "minutes" | "seconds" | "secondsRing";
export const canToggleWatchSeconds = (source: string) =>
    source === "timeSeconds" || source === "seconds" || source === "secondsRing";
export const isClockSource = (source: string): source is ClockSource =>
    source === "time" || source === "timeSeconds" || source === "hours" || source === "minutes" ||
    source === "seconds" || source === "secondsRing";
export type DateSource = "numericDate" | "date" | "weekday" | "day" | "month" | "year";
export const isDateSource = (source: string): source is DateSource =>
    source === "numericDate" || source === "date" || source === "weekday" ||
    source === "day" || source === "month" || source === "year";
export const isEditableTextSource = (source: string): boolean =>
    isClockSource(source) || isDateSource(source) || source === "divider" || isDataTextSource(source);
export const isDataTextSource = (source: string): boolean =>
    ["heartRate", "steps", "weeklyWalk", "floors", "weeklyRun", "temperature", "highLow",
        "temperatureHigh", "temperatureLow", "sunriseSunset", "bodyBattery", "stress", "recoveryTime", "rainChance", "wind", "battery", "alarms", "label"].includes(source) || isAdditionalDataSource(source);
export type ActivitySource = "heartRate" | "heartIcon" | "heartZones" | "floors" | "floorsIcon" | "floorsWeek" | "steps" | "weeklyWalk" | "weeklyRun" | "stepsIcon" | "walkIcon" | "runIcon" | "stepsWeek" | "walkWeek" | "runWeek"
    | "temperature" | "temperatureIcon" | "highLow" | "temperatureHigh" | "temperatureLow" | "highLowIcon"
    | "sunriseSunset" | "sunriseSunsetIcon" | "temperatureZones" | "solarTimeline"
    | "bodyBattery" | "bodyBatteryIcon" | "stress" | "stressIcon" | "recoveryTime" | "recoveryTimeIcon"
    | "rainChance" | "rainChanceIcon" | "wind" | "windIcon"
    | AdditionalDataSource | `${AdditionalDataSource}Icon`;
export interface ActivityAddOptions { value?: boolean; icon?: boolean; graph?: boolean; }
export type DividerSymbol = ":" | "." | "-" | "/" | "|";
export interface Typography {
    family: string;
    size: number;
    thickness: number;
    width: number;
    letterSpacing: number;
}
export type TextDefaults = Omit<Typography, "family">;
export interface TextPreset extends TextDefaults {
    id: string;
    name: string;
}
export type ColourChannel = "day" | "night" | `day:zone:${0 | 1 | 2 | 3 | 4}` | `night:zone:${0 | 1 | 2 | 3 | 4}`;
export type ColourPresetChannel = ColourChannel | "both";
export const defaultZoneColours = [0x4D9DE0, 0x35D7FF, 0x27813F, 0xFF7A00, 0xFF4D67] as const;
export interface ColourPreset {
    id: string;
    name: string;
    colour: number;
    /** Legacy presets use colour for both appearances. */
    nightColour?: number;
    /** Alternatives for channels linked to this style on the exported watch face. */
    watchColours?: WatchColourChoice[];
}
export const WATCH_OPTION_LIMIT = 8;
export const WATCH_COLOUR_NAME_LIMIT = 24;
export interface WatchColourChoice {
    name: string;
    colour: number;
    nightColour: number;
}
export const watchGraphMinimums: Readonly<Record<string, { width: number; height: number }>> = graphGeometry;
export interface WatchLayerOptions {
    seconds?: true;
    data?: string[];
    graphs?: string[];
    swaps?: string[];
    /** Library replacements only, hidden until their choice is selected. */
    hiddenSwaps?: string[];
    hide?: true;
    /** Legacy per-layer choices retained for editable design compatibility. */
    colours?: WatchColourChoice[];
}
export type WatchColourPreview = Readonly<Record<string, string>>;
export interface WatchSwapPreview {
    anchorId: string;
    choiceId: string;
    /** Omitted for a replacement layer. */
    kind?: "data" | "graphs";
}
/** Portable, row-major, MSB-first monochrome coverage; at most 64 × 64 pixels. */
export interface CustomIcon { name: string; width: number; height: number; bits: string; }
/** Native coverage relative to the original fill box. Omitted coverage fills the entire box. */
export interface AreaFillMask {
    width: number;
    height: number;
    rectangles: [x: number, y: number, width: number, height: number][];
}
export interface SceneElement {
    /** Opt-in choices exposed in the exported watch face settings. */
    watchOptions?: WatchLayerOptions;
    icon?: CustomIcon;
    areaFill?: AreaFillMask;
    id: string;
    source: string;
    /** The activity value this icon or graph accompanies. */
    activityId?: string;
    /** Translate the activity's icon and data together unless explicitly disabled. Graphs move independently. */
    moveTogether?: boolean;
    font: FontKey;
    x: number;
    y: number;
    width: number;
    height: number;
    /** Use explicit clipping dimensions or hug the live visible text ink. */
    boxSizing?: "fixed" | "hug";
    align: "left" | "centre" | "right";
    /** Align visible text ink within its box; omission preserves legacy layout. */
    verticalAlign?: "top" | "middle" | "bottom";
    colour: number;
    nightColour: number;
    /** Opaque text-box fill; omission keeps that appearance transparent. */
    backgroundColour?: number;
    nightBackgroundColour?: number;
    backgroundColourPresetId?: string;
    nightBackgroundColourPresetId?: string;
    colourPresetId?: string;
    nightColourPresetId?: string;
    /** Five independently editable bands for heart-rate and temperature charts. */
    zoneColours?: number[];
    nightZoneColours?: number[];
    zoneColourPresetIds?: (string | null)[];
    nightZoneColourPresetIds?: (string | null)[];
    visible: "both" | "day" | "night";
    text?: string;
    /** Live link to a named numeric typography preset. */
    textPresetId?: string;
    typography?: Typography;
    /** Size of the trailing :SS in HH:MM:SS; defaults to full. */
    secondsSize?: "full" | "half";
    /** When omitted, legacy dates, data and text with typography stay custom; clocks inherit. */
    inheritFont?: boolean;
    /** Character drawn by an independent divider element. Defaults to colon. */
    dividerSymbol?: DividerSymbol;
    /** Vertical placement of divider ink within its native text box. Defaults to middle. */
    dividerPosition?: "top" | "middle" | "bottom";
    /** Align all seconds-ring outer tick tips to the edge-clearance circumference. */
    ringTicksToCircumference?: boolean;
    /** Keep outer tips fixed and stretch all tick inner ends to edge clearance. */
    ringTicksStretchToCircumference?: boolean;
}
/** Preserve legacy date and data fonts unless inheritance is explicitly selected. */
export const inheritsFont = (element: Pick<SceneElement, "source" | "inheritFont" | "typography">): boolean =>
    element.inheritFont ?? (!isDateSource(element.source) && !isDataTextSource(element.source) && !element.typography);

export interface Scene {
    version: 2;
    name: string;
    device: Device;
    background: number;
    /** Low-power background colour. Defaults to black for older scenes. */
    nightBackground?: number;
    watchBackgrounds?: WatchColourChoice[];
    /** Font family inherited by editable text elements; defaults to time. */
    fontFamily?: string;
    /** Numeric typography used by new text elements and explicit default application. */
    textDefaults?: TextDefaults;
    /** Named numeric typography snapshots and the default for newly added text. */
    textPresets?: TextPreset[];
    colourPresets?: ColourPreset[];
    defaultTextPresetId?: string | null;
    /** Minimum radial clearance in native pixels; omitted for legacy scenes. */
    edgeInset?: number;
    elements: SceneElement[];
}
export interface MappedArea {
    id: string;
    source: string;
    label: string;
    x: number;
    y: number;
    width: number;
    height: number;
}
export interface RectOp {
    kind: "rect";
    /** Native element that owns this primitive, for browser-only movement previews. */
    elementId?: string;
    x: number;
    y: number;
    width: number;
    height: number;
    colour: number;
}
export interface BitmapOp {
    kind: "bitmap";
    x: number;
    y: number;
    width: number;
    height: number;
    sx: number;
    sy: number;
    colour: number;
    font: MaskKey;
    elementId: string;
}
export interface WatchMapping {
    scene: Scene;
    size: number;
    background: number;
    ops: Array<RectOp | BitmapOp>;
    areas: MappedArea[];
    assets: Partial<Record<MaskKey, string>>;
    mapping: string;
}
