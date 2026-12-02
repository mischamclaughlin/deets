"""Validate the optional controls advertised by a generated watch face."""

import json
from pathlib import Path

from designer_activity import ACTIVITY_GROUPS
from designer_colours import WATCH_OPTION_LIMIT, ZONE_SOURCES, colour_options


GRAPH_GEOMETRY_PATH = Path(__file__).resolve().parents[2] / "shared/watch-graph-geometry.json"
GRAPH_MINIMUMS = json.loads(GRAPH_GEOMETRY_PATH.read_text())

SECONDS_SOURCES = {"timeSeconds", "seconds", "secondsRing"}


def layer_options(options, source, width, height):
    if not isinstance(options, dict) or options.keys() - {"seconds", "data", "graphs", "colours"}:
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
    if "colours" in options:
        if source in ZONE_SOURCES:
            raise ValueError("Zone charts use individually configured band colours.")
        validated["colours"] = colour_options(options["colours"])
    return validated
