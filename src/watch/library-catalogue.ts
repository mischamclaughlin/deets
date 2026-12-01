import { dataMetrics } from "../../shared/data-metrics.ts";
import type { ActivitySource, ClockSource, DateSource } from "../../shared/scene.ts";

export type LibrarySource = ActivitySource | ClockSource | DateSource | "divider" | "battery" | "alarms" | "label";
export type LibraryCategory = "all" | "clock" | "health" | "activity" | "training" | "outdoors" | "weather" | "device";
/** Shared order and labels for the sidebar and Browse dialogue. */
export const libraryCategories = [
    { id: "clock", label: "Clock & date", initiallyOpen: true },
    { id: "health", label: "Health & recovery", initiallyOpen: true },
    { id: "activity", label: "Activity", initiallyOpen: false },
    { id: "training", label: "Training", initiallyOpen: false },
    { id: "outdoors", label: "Outdoors", initiallyOpen: false },
    { id: "weather", label: "Weather & sun", initiallyOpen: false },
    { id: "device", label: "Device & text", initiallyOpen: false },
] as const;
export interface LibraryEntry {
    source: LibrarySource;
    label: string;
    detail: string;
    category: Exclude<LibraryCategory, "all">;
    keywords: string;
}

export const libraryEntries: readonly LibraryEntry[] = [
    { source: "time", label: "Time", detail: "Hours & minutes", category: "clock", keywords: "clock hours minutes" },
    { source: "timeSeconds", label: "Time with seconds", detail: "Hours, minutes & seconds", category: "clock", keywords: "clock hh mm ss" },
    { source: "hours", label: "Hours", detail: "Hours only", category: "clock", keywords: "clock hh" },
    { source: "minutes", label: "Minutes", detail: "Minutes only", category: "clock", keywords: "clock mm" },
    { source: "seconds", label: "Seconds", detail: "Seconds only", category: "clock", keywords: "clock ss" },
    { source: "secondsRing", label: "Seconds ring", detail: "Outer seconds ticks", category: "clock", keywords: "clock seconds circle ring ticks" },
    { source: "date", label: "Full date", detail: "Weekday, day, month & year", category: "clock", keywords: "calendar full date" },
    { source: "weekday", label: "Weekday", detail: "Day of the week", category: "clock", keywords: "calendar day monday" },
    { source: "day", label: "Day of month", detail: "Day number", category: "clock", keywords: "calendar date dd" },
    { source: "month", label: "Month", detail: "Month name", category: "clock", keywords: "calendar date month" },
    { source: "year", label: "Year", detail: "Four-digit year", category: "clock", keywords: "calendar date year yyyy" },
    { source: "numericDate", label: "Date", detail: "Day, month & year", category: "clock", keywords: "calendar weekday" },
    { source: "divider", label: "Divider", detail: "An independent separator", category: "clock", keywords: "colon punctuation separator" },
    { source: "battery", label: "Battery", detail: "Remaining battery percentage", category: "device", keywords: "power charge percentage device" },
    { source: "alarms", label: "Alarms", detail: "Enabled alarm count", category: "device", keywords: "device alarm wake count" },
    { source: "label", label: "Custom text", detail: "Your own text label", category: "device", keywords: "design label custom text words letters" },
    { source: "bodyBattery", label: "Body Battery", detail: "Remaining energy · 0–100", category: "health", keywords: "energy charge wellbeing health" },
    { source: "bodyBatteryIcon", label: "Body Battery icon", detail: "Energy symbol", category: "health", keywords: "energy charge symbol" },
    { source: "stress", label: "Stress", detail: "Current stress level · 0–100", category: "health", keywords: "wellbeing health stress level" },
    { source: "stressIcon", label: "Stress icon", detail: "Stress symbol", category: "health", keywords: "stress health symbol" },
    { source: "recoveryTime", label: "Recovery time", detail: "Time remaining until recovered", category: "health", keywords: "rest training recovery hours minutes" },
    { source: "recoveryTimeIcon", label: "Recovery icon", detail: "Recovery symbol", category: "health", keywords: "rest recovery timer symbol" },
    { source: "rainChance", label: "Rain chance", detail: "Chance of precipitation · %", category: "weather", keywords: "rain precipitation chance probability wet weather" },
    { source: "rainChanceIcon", label: "Rain icon", detail: "Precipitation symbol", category: "weather", keywords: "rain precipitation symbol" },
    { source: "wind", label: "Wind", detail: "Wind speed and direction", category: "weather", keywords: "wind speed direction bearing breeze mph kmh" },
    { source: "windIcon", label: "Wind icon", detail: "Wind symbol", category: "weather", keywords: "wind breeze symbol" },
    { source: "heartRate", label: "Heart rate", detail: "Current beats per minute", category: "health", keywords: "value pulse bpm health heart rate" },
    { source: "heartIcon", label: "Heart icon", detail: "Heart-rate symbol", category: "health", keywords: "symbol pulse bpm health heart" },
    { source: "heartZones", label: "Heart-rate zones", detail: "Current heart rate across five zones", category: "health", keywords: "heart rate pulse bpm health graph chart zones band" },
    { source: "steps", label: "Steps", detail: "Today's step count", category: "activity", keywords: "value daily count" },
    { source: "stepsIcon", label: "Steps icon", detail: "Footsteps", category: "activity", keywords: "symbol footprints" },
    { source: "stepsWeek", label: "Steps graph", detail: "Daily steps · Monday–Sunday", category: "activity", keywords: "weekly chart bars" },
    { source: "floors", label: "Flights climbed", detail: "Today's flights of stairs", category: "activity", keywords: "value daily floors stairs staircase" },
    { source: "floorsIcon", label: "Stairs icon", detail: "Flights of stairs", category: "activity", keywords: "symbol daily floors staircase" },
    { source: "floorsWeek", label: "Flights graph", detail: "Daily flights · Monday–Sunday", category: "activity", keywords: "weekly chart bars floors stairs staircase flights of stairs" },
    { source: "weeklyWalk", label: "Walking", detail: "Recorded distance this week", category: "activity", keywords: "value weekly walk distance" },
    { source: "walkIcon", label: "Walking icon", detail: "Footsteps", category: "activity", keywords: "symbol walk footprints" },
    { source: "walkWeek", label: "Walking graph", detail: "Daily distance · Monday–Sunday", category: "activity", keywords: "weekly walk chart bars" },
    { source: "weeklyRun", label: "Running", detail: "Distance this week", category: "activity", keywords: "value weekly run distance" },
    { source: "runIcon", label: "Running icon", detail: "Runner", category: "activity", keywords: "symbol run" },
    { source: "runWeek", label: "Running graph", detail: "Daily distance · Monday–Sunday", category: "activity", keywords: "weekly run chart bars" },
    { source: "temperature", label: "Current temperature", detail: "Weather conditions and current temperature", category: "weather", keywords: "value current temperature weather degrees celsius fahrenheit thermometer" },
    { source: "temperatureIcon", label: "Weather icon", detail: "Changes with the weather conditions", category: "weather", keywords: "symbol temperature weather sun cloud rain snow wind mist thermometer" },
    { source: "highLow", label: "High / low temperature", detail: "Today's forecast high and low", category: "weather", keywords: "value temperature forecast high low maximum minimum range" },
    { source: "temperatureHigh", label: "High temperature", detail: "Today's forecast high", category: "weather", keywords: "value temperature forecast high maximum" },
    { source: "temperatureLow", label: "Low temperature", detail: "Today's forecast low", category: "weather", keywords: "value temperature forecast low minimum" },
    { source: "highLowIcon", label: "Forecast icon", detail: "Thermometer and sun", category: "weather", keywords: "symbol forecast temperature thermometer sun" },
    { source: "temperatureZones", label: "Temperature band", detail: "Current temperature across five zones", category: "weather", keywords: "graph chart temperature zones band current cold warm hot" },
    { source: "sunriseSunset", label: "Sunrise / sunset", detail: "The next sunrise or sunset", category: "weather", keywords: "value sun sunrise sunset solar next event dawn dusk" },
    { source: "sunriseSunsetIcon", label: "Sunrise / sunset icon", detail: "Matches the next solar event", category: "weather", keywords: "symbol sun sunrise sunset solar dawn dusk" },
    { source: "solarTimeline", label: "Daylight graph", detail: "Daylight and the current time", category: "weather", keywords: "graph chart sun sunrise sunset solar daylight timeline noon" },
    ...dataMetrics.flatMap((metric): LibraryEntry[] => [
        { source: metric.source, label: metric.label, detail: metric.detail, category: metric.category, keywords: metric.keywords },
        { source: `${metric.source}Icon`, label: `${metric.label} icon`, detail: `${metric.label} symbol`, category: metric.category, keywords: `${metric.keywords} icon symbol` },
    ]),
];

export const activityParts: Partial<Record<LibrarySource, { icon: LibrarySource; graph?: LibrarySource; graphLabel?: string }>> = {
    ...Object.fromEntries(dataMetrics.map((metric) => [metric.source, { icon: `${metric.source}Icon` as LibrarySource }])),
    bodyBattery: { icon: "bodyBatteryIcon" },
    stress: { icon: "stressIcon" },
    recoveryTime: { icon: "recoveryTimeIcon" },
    rainChance: { icon: "rainChanceIcon" },
    wind: { icon: "windIcon" },
    heartRate: { icon: "heartIcon", graph: "heartZones", graphLabel: "Heart-rate zones" },
    steps: { icon: "stepsIcon", graph: "stepsWeek" },
    floors: { icon: "floorsIcon", graph: "floorsWeek" },
    weeklyWalk: { icon: "walkIcon", graph: "walkWeek" },
    weeklyRun: { icon: "runIcon", graph: "runWeek" },
    temperature: { icon: "temperatureIcon", graph: "temperatureZones", graphLabel: "Temperature band" },
    highLow: { icon: "highLowIcon", graph: "temperatureZones", graphLabel: "Temperature band" },
    temperatureHigh: { icon: "highLowIcon" },
    temperatureLow: { icon: "highLowIcon" },
    sunriseSunset: { icon: "sunriseSunsetIcon", graph: "solarTimeline", graphLabel: "Daylight graph" },
};

/** Browse groups related choices; the sidebar exposes every supported part directly. */
export const libraryItems = libraryEntries.filter((entry) => ["time", "numericDate", "divider", "battery", "alarms", "label"].includes(entry.source) || activityParts[entry.source]);
export const sidebarEntries = libraryEntries;
export const sidebarKinds = ["Values", "Icons", "Graphs"] as const;
export function sidebarKind(source: LibrarySource): typeof sidebarKinds[number] {
    if (Object.values(activityParts).some((parts) => parts.icon === source)) return "Icons";
    if (source === "secondsRing" || Object.values(activityParts).some((parts) => parts.graph === source)) return "Graphs";
    return "Values";
}

const searchWords = (text: string) => text.toLocaleLowerCase("en-GB").match(/[\p{L}\p{N}]+/gu) ?? [];
const searchableBySource = new Map(libraryEntries.map(({ source, label, detail, keywords }) =>
    [source, searchWords(`${label} ${detail} ${keywords}`)]));

function matches(terms: readonly string[], words: readonly string[]) {
    return terms.every((term) => words.some((word) => word.startsWith(term)));
}

export function matchingEntries(category: LibraryCategory, query: string): readonly LibraryEntry[] {
    const terms = searchWords(query);
    return libraryItems.filter((entry) => {
        if (category !== "all" && entry.category !== category) return false;
        const parts = activityParts[entry.source];
        const words = [entry.source, parts?.icon, parts?.graph].flatMap((source) =>
            source ? searchableBySource.get(source) ?? [] : []);
        return matches(terms, words);
    });
}

export function matchingSidebarEntries(query: string): readonly LibraryEntry[] {
    const terms = searchWords(query);
    return terms.length ? sidebarEntries.filter(({ source }) => matches(terms, searchableBySource.get(source) ?? [])) : sidebarEntries;
}
