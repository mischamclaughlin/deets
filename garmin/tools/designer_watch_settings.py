"""Generate opt-in native settings and their changes to canonical export rows."""

from collections import Counter

from designer_activity import ACTIVITY_GROUPS, ICON_MASKS
from designer_charts import device_colour
from designer_export_icons import icon_signature


def alternative_elements(scene):
    """Prepare alternative value and linked icon sources with their original geometry."""
    data = {element["id"]: element["watchOptions"]["data"] for element in scene["elements"]
            if element.get("watchOptions", {}).get("data")}
    alternatives = {}
    for index, element in enumerate(scene["elements"]):
        sources = data.get(element["id"], ())
        if element["source"] in ICON_MASKS:
            sources = [ACTIVITY_GROUPS[source][0] for source in data.get(element.get("activityId"), ())]
        if sources:
            alternatives[index] = [{**element, "source": source} for source in sources]
    return alternatives


def colour_scheme_control(scene, catalogue):
    """Align each configured colour to the same named on-watch scheme."""
    names = {}
    fields = []

    def add_fields(day_field, night_field, original, choices, quantise):
        if not choices:
            return
        for choice in choices:
            names.setdefault(choice["name"].lower(), choice["name"])
        for field, channel in ((day_field, "colour"), (night_field, "nightColour")):
            overrides = {choice["name"].lower(): quantise(choice[channel]) for choice in choices}
            fields.append((field, quantise(original[channel]), overrides))

    def unchanged(colour):
        return colour

    add_fields("_watchDayBackground", "_watchNightBackground",
               {"colour": scene["background"], "nightColour": scene.get("nightBackground", 0)},
               scene.get("watchBackgrounds", []), unchanged)
    for index, element in enumerate(scene["elements"]):
        row = f"_elements[{index}]"
        kind = catalogue[element["source"]]["kind"]
        add_fields(f"{row}[6]", f"{row}[7]", element, element.get("watchOptions", {}).get("colours", []),
                   device_colour if kind in {"text", "fill"} else unchanged)

    if not names:
        return None
    return ("Colour scheme", ["Original", *names.values()], [
        (field, [original, *[overrides.get(key, original) for key in names]])
        for field, original, overrides in fields
    ])


def watch_controls(scene, catalogue, alternatives, icon_fonts):
    """Each menu choice supplies independent replacements for its affected fields."""
    elements = scene["elements"]
    scheme_control = colour_scheme_control(scene, catalogue)
    controls = [scheme_control] if scheme_control else []

    labels = [element.get("icon", {}).get("name", catalogue[element["source"]]["label"]) for element in elements]
    duplicates = Counter(labels)
    sequence = Counter()
    for index, (element, label) in enumerate(zip(elements, labels)):
        sequence[label] += 1
        if duplicates[label] > 1:
            label = f"{label} {sequence[label]}"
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
    for index, (_, labels, fields) in enumerate(controls):
        lines.append(f"        selection = DesignerWatchSettings.selection({index}, {len(labels)});")
        lines.extend(f"        {field} = {mc(values)}[selection];" for field, values in fields)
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
