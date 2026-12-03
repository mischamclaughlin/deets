"""Generate opt-in native settings and their changes to canonical export rows."""

from collections import Counter

from designer_activity import ACTIVITY_GROUPS, ICON_MASKS
from designer_charts import device_colour
from designer_colours import TEXT_BACKGROUND_CHANNELS, zone_colours
from designer_export_icons import icon_signature
from designer_watch_options import inactive_swap_ids, swap_unit


def alternative_elements(scene):
    """Prepare alternate data, icons and graphs with their original geometry."""
    data = {element["id"]: element["watchOptions"]["data"] for element in scene["elements"]
            if element.get("watchOptions", {}).get("data")}
    alternatives = {}
    for index, element in enumerate(scene["elements"]):
        sources = element.get("watchOptions", {}).get("graphs") or data.get(element["id"], ())
        if element["source"] in ICON_MASKS:
            sources = [ACTIVITY_GROUPS[source][0] for source in data.get(element.get("activityId"), ())]
        if sources:
            alternatives[index] = [{**element, "source": source} for source in sources]
    return alternatives


def colour_controls(scene, catalogue):
    """Link each watch choice to the style's existing native colour fields."""
    controls = []
    backgrounds = scene.get("watchBackgrounds", [])
    if backgrounds:
        controls.append(("Background", ["Original", *[choice["name"] for choice in backgrounds]], [
            ("_watchDayBackground", [scene["background"], *[choice["colour"] for choice in backgrounds]]),
            ("_watchNightBackground", [scene.get("nightBackground", 0), *[choice["nightColour"] for choice in backgrounds]]),
        ]))

    options = {preset["id"]: preset["watchColours"] for preset in scene.get("colourPresets", [])
               if preset.get("watchColours")}
    fields = {identity: [] for identity in options}

    def unchanged(colour):
        return colour

    def add_field(identity, field, original, colour_key, quantise=unchanged):
        if identity in options:
            values = [quantise(original), *[quantise(choice[colour_key]) for choice in options[identity]]]
            fields[identity].append((field, values))

    for index, element in enumerate(scene["elements"]):
        row = f"_elements[{index}]"
        kind = catalogue[element["source"]]["kind"]
        quantise = device_colour if kind in {"text", "fill"} else unchanged
        graph_choices = element.get("watchOptions", {}).get("graphs", [])
        uses_single_colour = kind != "zones" or any(catalogue[source]["kind"] != "zones" for source in graph_choices)
        for night, colour_key, field in ((False, "colour", 6), (True, "nightColour", 7)):
            link_key = "nightColourPresetId" if night else "colourPresetId"
            identity = element.get(link_key)
            if kind == "zones":
                band_key = "nightZoneColourPresetIds" if night else "zoneColourPresetIds"
                links = element.get(band_key, [identity] * 5)
                palette_field = 24 if night else 23
                for band, (link, original) in enumerate(zip(links, zone_colours(element, night=night))):
                    add_field(link, (f"{row}[{palette_field}]", band), original, colour_key)
            if uses_single_colour:
                add_field(identity, f"{row}[{field}]", element[colour_key], colour_key, quantise)
            background_key, background_link = TEXT_BACKGROUND_CHANNELS[night]
            if background_link in element:
                add_field(element[background_link], f"{row}[{26 if night else 25}]",
                          element[background_key], colour_key, device_colour)

    for preset in scene.get("colourPresets", []):
        identity = preset["id"]
        if fields.get(identity):
            labels = ["Original", *[choice["name"] for choice in options[identity]]]
            controls.append((f"{preset['name']} style", labels, fields[identity]))
    return controls


def layer_labels(scene, catalogue):
    names = [element.get("icon", {}).get("name", catalogue[element["source"]]["label"]) for element in scene["elements"]]
    duplicates = Counter(names)
    sequence = Counter()
    labels = []
    for name in names:
        sequence[name] += 1
        labels.append(f"{name} {sequence[name]}" if duplicates[name] > 1 else name)
    return labels


def swap_controls(scene, groups, labels):
    indices = {element["id"]: index for index, element in enumerate(scene["elements"])}
    controls = []
    inactive = inactive_swap_ids(scene)
    for anchor, alternatives in groups:
        anchor_index = indices[anchor]
        element = scene["elements"][anchor_index]
        units = [set(swap_unit(scene, element_id)) for element_id in [anchor, *alternatives]]
        members = set.union(*units)
        choices = [members - inactive, *units[1:]]
        choice_labels = ["Original", *[labels[indices[element_id]] for element_id in alternatives]]
        if element["watchOptions"].get("hide"):
            choices.append(set())
            choice_labels.append("Hide")
        fields = [(f"_swapHidden[{index}]", [member not in unit for unit in choices])
                  for member, index in indices.items() if member in members]
        controls.append((f"{labels[anchor_index]} layer", choice_labels, fields))
    return controls


def watch_controls(scene, catalogue, alternatives, icon_fonts, groups=()):
    """Each menu choice supplies independent replacements for its affected fields."""
    elements = scene["elements"]
    controls = colour_controls(scene, catalogue)
    labels = layer_labels(scene, catalogue)
    for index, (element, label) in enumerate(zip(elements, labels)):
        options = element.get("watchOptions", {})
        source = element["source"]
        row = f"_elements[{index}]"
        if options.get("seconds"):
            if source == "timeSeconds":
                target, original, hidden = f"{row}[0]", source, "time"
            else:
                target, original, hidden = f"{row}[8]", {"both": 0, "day": 1, "night": 2}[element["visible"]], 3
            controls.append((label, ["Original", "Hide seconds"], [(target, [original, hidden])]))
        if options.get("data"):
            variants = [source, *options["data"]]
            # An alternate clips to the designed box even when the original can hug its content.
            fields = [
                (f"{row}[0]", variants),
                (f"{row}[19]", [element.get("boxSizing") == "hug", *[False] * (len(variants) - 1)]),
            ]
            for companion_index, companion in enumerate(elements):
                if companion.get("activityId") != element["id"] or companion["source"] not in ICON_MASKS:
                    continue
                icons = [companion, *alternatives[companion_index]]
                fields.extend([
                    (f"_elements[{companion_index}][0]", [icon["source"] for icon in icons]),
                    (f"_elements[{companion_index}][1]", [icon_fonts[icon_signature(icon)] for icon in icons]),
                ])
            controls.append((f"{label} data", [catalogue[item]["label"] for item in variants], fields))
        if options.get("graphs"):
            variants = [source, *options["graphs"]]
            controls.append((f"{label} graph", [catalogue[item]["label"] for item in variants], [
                (f"{row}[0]", variants),
                (f"{row}[10]", [catalogue[item]["kind"] for item in variants]),
            ]))
    controls.extend(swap_controls(scene, groups, labels))
    return controls


def watch_settings_cost(controls):
    """Allow for the root menu, one open submenu and the selection table literals."""
    if not controls:
        return 0
    root = sum(96 + len(label.encode()) * 2 for label, _, _ in controls)
    submenu = max(sum(96 + len(label.encode()) * 2 for label in labels) for _, labels, _ in controls)
    literals = sum(16 + 12 * len(values) for _, _, fields in controls for _, values in fields)
    return root + submenu + literals


def watch_refresh_source(controls, mc):
    lines = []
    palettes = {}
    for index, (_, labels, fields) in enumerate(controls):
        lines.append(f"        selection = DesignerWatchSettings.selection({index}, {len(labels)});")
        for field, values in fields:
            if isinstance(field, tuple):
                row, band = field
                if row not in palettes:
                    local = f"palette{len(palettes)}"
                    palettes[row] = local
                    lines.append(f"        var {local} = {row} as Array<Number>;")
                field = f"{palettes[row]}[{band}]"
            lines.append(f"        {field} = {mc(values)}[selection];")
    return """    private function refreshWatchSettings() as Void {
        if (_watchSettingsRevision == DesignerWatchSettings.revision) { return; }
        _watchSettingsRevision = DesignerWatchSettings.revision;
        _glyphCache = {};
        var selection = 0;
""" + "\n".join(lines) + "\n    }"


def watch_settings_source(controls, mc):
    menus = [[title, labels] for title, labels, _ in controls]
    return SETTINGS_SOURCE.replace("@MENUS@", mc(menus), 1)


SETTINGS_APP_METHOD = """    function getSettingsView() as [WatchUi.Views] or [WatchUi.Views, WatchUi.InputDelegates] or Null {
        return DesignerWatchSettings.settingsView();
    }
"""

SETTINGS_SOURCE = """using Toybox.Application.Storage;
using Toybox.WatchUi;
import Toybox.Lang;

module DesignerWatchSettings {
    var revision = 0;

    function selection(id as Number, count as Number) as Number {
        var value = Storage.getValue(id);
        if (value instanceof Number && value >= 0 && value < count) {
            return value;
        }
        return 0;
    }

    function settingsView() as [WatchUi.Views, WatchUi.InputDelegates] {
        var controls = @MENUS@;
        var menu = new WatchUi.Menu2({:title => "Watch face settings"});
        for (var i = 0; i < controls.size(); i += 1) {
            menu.addItem(new WatchUi.MenuItem(controls[i][0], null, i, null));
        }
        return [menu, new DesignerWatchSettingsDelegate(controls)];
    }
}

class DesignerWatchSettingsDelegate extends WatchUi.Menu2InputDelegate {
    private var _controls as Array;

    function initialize(controls as Array) {
        Menu2InputDelegate.initialize();
        _controls = controls;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var id = item.getId() as Number;
        var control = _controls[id] as [String, Array<String>];
        var labels = control[1] as Array<String>;
        var selected = DesignerWatchSettings.selection(id, labels.size());
        var menu = new WatchUi.Menu2({:title => control[0]});
        for (var i = 0; i < labels.size(); i += 1) {
            menu.addItem(new WatchUi.MenuItem(labels[i], i == selected ? "Selected" : null, i, null));
        }
        WatchUi.pushView(menu, new DesignerWatchChoiceDelegate(id), WatchUi.SLIDE_LEFT);
    }
}

class DesignerWatchChoiceDelegate extends WatchUi.Menu2InputDelegate {
    private var _setting as Number;

    function initialize(setting as Number) {
        Menu2InputDelegate.initialize();
        _setting = setting;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        Storage.setValue(_setting, item.getId() as Number);
        DesignerWatchSettings.revision += 1;
        WatchUi.popView(WatchUi.SLIDE_RIGHT);
        WatchUi.requestUpdate();
    }
}
"""
