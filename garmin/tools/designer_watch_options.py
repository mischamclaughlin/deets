"""Validate the optional controls advertised by a generated watch face."""

import json
from pathlib import Path

from designer_activity import ACTIVITY_GROUPS, ICON_MASKS
from designer_colours import WATCH_OPTION_LIMIT, ZONE_SOURCES, colour_options


GRAPH_GEOMETRY_PATH = Path(__file__).resolve().parents[2] / "shared/watch-graph-geometry.json"
GRAPH_MINIMUMS = json.loads(GRAPH_GEOMETRY_PATH.read_text())

SECONDS_SOURCES = {"timeSeconds", "seconds", "secondsRing"}


def layer_options(options, source, width, height):
    if not isinstance(options, dict) or options.keys() - {"seconds", "data", "graphs", "swaps", "hiddenSwaps", "hide", "colours"}:
        raise ValueError("Choose supported on-watch options for this layer.")
    validated = {}
    if "seconds" in options:
        if options["seconds"] is not True or source not in SECONDS_SOURCES:
            raise ValueError("Only layers with seconds can offer a seconds toggle.")
        validated["seconds"] = True
    if "data" in options:
        alternatives = options["data"]
        if (source not in ACTIVITY_GROUPS or not isinstance(alternatives, list) or len(alternatives) > WATCH_OPTION_LIMIT
                or any(not isinstance(item, str) or item not in ACTIVITY_GROUPS or item == source for item in alternatives)
                or len(set(alternatives)) != len(alternatives)):
            raise ValueError("Choose up to eight distinct alternate data values for this layer.")
        validated["data"] = list(alternatives)
    if "graphs" in options:
        graphs = options["graphs"]
        if (source not in GRAPH_MINIMUMS or not isinstance(graphs, list) or len(graphs) > WATCH_OPTION_LIMIT
                or any(not isinstance(item, str) or item not in GRAPH_MINIMUMS or item == source for item in graphs)
                or len(set(graphs)) != len(graphs)):
            raise ValueError("Choose distinct alternate graphs for this graph layer.")
        for graph in graphs:
            minimum = GRAPH_MINIMUMS[graph]
            if width < minimum["width"] or height < minimum["height"]:
                raise ValueError("The layer is too small for an on-watch graph choice. Enlarge its box or remove that choice.")
        validated["graphs"] = list(graphs)
    if "swaps" in options:
        swaps = options["swaps"]
        if (not isinstance(swaps, list) or len(swaps) > WATCH_OPTION_LIMIT
                or any(not isinstance(identity, str) for identity in swaps) or len(set(swaps)) != len(swaps)):
            raise ValueError("Choose distinct replacement layers for Element swap.")
        validated["swaps"] = list(swaps)
    if "hiddenSwaps" in options:
        hidden = options["hiddenSwaps"]
        if (not isinstance(hidden, list)
                or any(not isinstance(identity, str) or identity not in validated.get("swaps", []) for identity in hidden)
                or len(set(hidden)) != len(hidden)):
            raise ValueError("Hidden Element swap alternatives must be distinct members of the same swap.")
        validated["hiddenSwaps"] = list(hidden)
    if "hide" in options:
        if options["hide"] is not True:
            raise ValueError("Enable Hide with an on-watch visibility toggle.")
        validated["hide"] = True
    if "colours" in options:
        if source in ZONE_SOURCES:
            raise ValueError("Zone charts use individually configured band colours.")
        validated["colours"] = colour_options(options["colours"])
    return validated


def swap_groups(scene):
    for element in scene["elements"]:
        options = element.get("watchOptions", {})
        swaps = options.get("swaps", [])
        if swaps or options.get("hide"):
            yield element["id"], swaps


def swap_unit(scene, element_id):
    return [element_id, *[element["id"] for element in scene["elements"]
                          if element["source"] in ICON_MASKS and element.get("activityId") == element_id]]


def swap_alternative_ids(scene):
    """Find every alternative root, irrespective of its initial visibility."""
    return {identity for _, alternatives in swap_groups(scene) for identity in alternatives}


def inactive_swap_ids(scene):
    """Find layers that begin hidden, including the companions of created alternatives."""
    return {identity for anchor in scene["elements"]
            for alternative in anchor.get("watchOptions", {}).get("hiddenSwaps", [])
            for identity in swap_unit(scene, alternative)}


def swap_preview_hidden_ids(scene, preview, hidden):
    """Isolate a selected alternative while retaining defaults for other swap groups."""
    invalid = "Choose a replacement from the selected Element swap."
    if (not isinstance(preview, dict) or set(preview) != {"anchorId", "choiceId"}
            or not isinstance(preview["anchorId"], str) or not isinstance(preview["choiceId"], str)):
        raise ValueError(invalid)
    anchor, choice = preview["anchorId"], preview["choiceId"]
    alternatives = dict(swap_groups(scene)).get(anchor, [])
    if choice not in alternatives:
        raise ValueError(invalid)
    group = {member for element_id in [anchor, *alternatives] for member in swap_unit(scene, element_id)}
    return (hidden | group) - set(swap_unit(scene, choice))


def validate_swap_groups(scene):
    eligible = {element["id"] for element in scene["elements"]
                if not (element["source"] in ICON_MASKS and element.get("activityId"))}
    assigned = set()
    for anchor, alternatives in swap_groups(scene):
        for root in (anchor, *alternatives):
            if root not in eligible:
                raise ValueError("Choose an existing layer. Linked icons use their data layer’s Element swap.")
            if root in assigned:
                raise ValueError("A layer can belong to only one Element swap.")
            assigned.add(root)


def remove_swap_reference(scene, element_id):
    for element in scene["elements"]:
        options = element.get("watchOptions")
        if options and element_id in options.get("swaps", []):
            for key in ("swaps", "hiddenSwaps"):
                remaining = [identity for identity in options.get(key, []) if identity != element_id]
                if remaining:
                    options[key] = remaining
                else:
                    options.pop(key, None)
            if not options:
                element.pop("watchOptions")
