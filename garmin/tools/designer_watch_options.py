"""Validate the optional controls advertised by a generated watch face."""

import unicodedata

from designer_activity import ACTIVITY_GROUPS
from designer_colours import ZONE_SOURCES, colour_value


SECONDS_SOURCES = {"timeSeconds", "seconds", "secondsRing"}
OPTION_LIMIT = 8
COLOUR_NAME_LIMIT = 24


def colour_options(options):
    if not isinstance(options, list) or len(options) > OPTION_LIMIT:
        raise ValueError("Choose at most eight on-watch colour alternatives.")
    validated, names = [], {"original"}
    for option in options:
        if not isinstance(option, dict) or option.keys() != {"name", "colour", "nightColour"}:
            raise ValueError("Each on-watch colour needs a name and Day and Night colours.")
        name = option["name"]
        if (not isinstance(name, str) or not 1 <= len(name.strip()) <= COLOUR_NAME_LIMIT
                or name.strip().lower() in names or any(unicodedata.category(char) in {"Cc", "Cs"} for char in name)):
            raise ValueError("Give each on-watch colour a unique name from 1 to 24 characters, other than Original.")
        name = name.strip()
        names.add(name.lower())
        validated.append({"name": name, "colour": colour_value(option["colour"]),
                          "nightColour": colour_value(option["nightColour"])})
    return validated


def layer_options(options, source):
    if not isinstance(options, dict) or options.keys() - {"seconds", "data", "colours"}:
        raise ValueError("Choose supported on-watch options for this layer.")
    validated = {}
    if "seconds" in options:
        if options["seconds"] is not True or source not in SECONDS_SOURCES:
            raise ValueError("Only layers with seconds can offer a seconds toggle.")
        validated["seconds"] = True
    if "data" in options:
        alternatives = options["data"]
        if (source not in ACTIVITY_GROUPS or not isinstance(alternatives, list) or len(alternatives) > OPTION_LIMIT
                or any(not isinstance(item, str) or item not in ACTIVITY_GROUPS or item == source for item in alternatives)
                or len(set(alternatives)) != len(alternatives)):
            raise ValueError("Choose up to eight distinct alternate data values for this layer.")
        validated["data"] = list(alternatives)
    if "colours" in options:
        if source in ZONE_SOURCES:
            raise ValueError("Zone charts use individually configured band colours.")
        validated["colours"] = colour_options(options["colours"])
    return validated
