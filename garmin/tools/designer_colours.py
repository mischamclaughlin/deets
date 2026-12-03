"""Validated RGB values and reusable live colour presets."""
import re
import unicodedata


def colour_value(value):
    if type(value) is not int or not 0 <= value <= 0xFFFFFF:
        raise ValueError("Choose an RGB colour from 0x000000 to 0xFFFFFF.")
    return value


WATCH_OPTION_LIMIT = 8
WATCH_COLOUR_NAME_LIMIT = 24


def colour_options(options):
    if not isinstance(options, list) or len(options) > WATCH_OPTION_LIMIT:
        raise ValueError("Choose at most eight on-watch colour alternatives.")
    validated, names = [], {"original"}
    for option in options:
        if not isinstance(option, dict) or option.keys() != {"name", "colour", "nightColour"}:
            raise ValueError("Each on-watch colour needs a name and Day and Night colours.")
        name = option["name"]
        if (not isinstance(name, str) or not 1 <= len(name.strip()) <= WATCH_COLOUR_NAME_LIMIT
                or name.strip().lower() in names or any(unicodedata.category(char) in {"Cc", "Cs"} for char in name)):
            raise ValueError("Give each on-watch colour a unique name from 1 to 24 characters, other than Original.")
        name = name.strip()
        names.add(name.lower())
        validated.append({"name": name, "colour": colour_value(option["colour"]),
                          "nightColour": colour_value(option["nightColour"])})
    return validated


def colour_presets(value):
    if not isinstance(value, list) or len(value) > 20:
        raise ValueError("Keep at most 20 named colour presets.")
    result, identities, names = [], set(), set()
    for original in value:
        required = {"id", "name", "colour"}
        if not isinstance(original, dict) or not required <= original.keys() or original.keys() - required - {"nightColour", "watchColours"}:
            raise ValueError("Each colour preset needs an identifier, name and RGB colour.")
        identity, name = original["id"], original["name"]
        if not isinstance(identity, str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,63}", identity) or identity in identities:
            raise ValueError("Each colour preset needs a unique valid identifier.")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 40 or name.strip().casefold() in names:
            raise ValueError("Give each colour preset a unique name from 1 to 40 characters.")
        identities.add(identity)
        names.add(name.strip().casefold())
        preset = {"id": identity, "name": name.strip(), "colour": colour_value(original["colour"])}
        if "nightColour" in original:
            preset["nightColour"] = colour_value(original["nightColour"])
        if "watchColours" in original:
            preset["watchColours"] = colour_options(original["watchColours"])
        result.append(preset)
    return result


def preset_colour(preset, night=False):
    return preset.get("nightColour", preset["colour"]) if night else preset["colour"]


DEFAULT_ZONE_COLOURS = (0x4D9DE0, 0x35D7FF, 0x27813F, 0xFF7A00, 0xFF4D67)
ZONE_SOURCES = {"heartZones", "temperatureZones"}


def colour_channel(channel):
    if not isinstance(channel, str) or not re.fullmatch(r"(day|night)(:zone:[0-4])?", channel):
        raise ValueError("Choose a day, night or chart-band colour channel.")
    night = channel.startswith("night")
    index = int(channel[-1]) if ":zone:" in channel else None
    if index is None:
        return ("nightColour", "nightColourPresetId", None) if night else ("colour", "colourPresetId", None)
    return ("nightZoneColours", "nightZoneColourPresetIds", index) if night else ("zoneColours", "zoneColourPresetIds", index)


def zone_colours(element, night=False):
    key = "nightZoneColours" if night else "zoneColours"
    return element.get(key, DEFAULT_ZONE_COLOURS)


def set_channel(element, channel, colour=None, preset_id=None):
    value_key, link_key, index = colour_channel(channel)
    if index is None:
        if colour is not None:
            element[value_key] = colour
        if preset_id is None:
            element.pop(link_key, None)
        else:
            element[link_key] = preset_id
        if element["source"] in ZONE_SOURCES:
            palette_key, links_key = (("zoneColours", "zoneColourPresetIds") if channel == "day"
                                      else ("nightZoneColours", "nightZoneColourPresetIds"))
            if colour is not None:
                element[palette_key] = [colour] * 5
            element.pop(links_key, None)
        return
    if element["source"] not in ZONE_SOURCES:
        raise ValueError("Choose a heart-rate or temperature zone chart to edit a band.")
    if colour is not None:
        element[value_key] = list(element.get(value_key, DEFAULT_ZONE_COLOURS))
        element[value_key][index] = colour
    links = list(element.get(link_key, [None] * 5))
    links[index] = preset_id
    if any(link is not None for link in links):
        element[link_key] = links
    else:
        element.pop(link_key, None)
    # A band edit makes its appearance independent of a whole-chart preset.
    element.pop("nightColourPresetId" if channel.startswith("night") else "colourPresetId", None)


TEXT_BACKGROUND_CHANNELS = (
    ("backgroundColour", "backgroundColourPresetId"),
    ("nightBackgroundColour", "nightBackgroundColourPresetId"),
)


def watch_colour_preview(scene, choices, night):
    """Apply the watch's independent Background and Style settings to a render copy."""
    options = {"background": scene.get("watchBackgrounds", [])}
    options.update({f"style:{preset['id']}": preset.get("watchColours", []) for preset in scene.get("colourPresets", [])})
    if not isinstance(choices, dict) or not choices or choices.keys() - options.keys():
        raise ValueError("Choose existing on-watch colour alternatives.")
    colour_key = "nightColour" if night else "colour"
    selected = {}
    for target, name in choices.items():
        choice = next((choice for choice in options[target] if choice["name"] == name), None)
        if choice is None:
            raise ValueError("Choose existing on-watch colour alternatives.")
        selected[target] = choice[colour_key]

    background_key = "nightBackground" if night else "background"
    rendered = {**scene, "elements": []}
    if "background" in selected:
        rendered[background_key] = selected["background"]
    link_key = "nightColourPresetId" if night else "colourPresetId"
    palette_key = "nightZoneColours" if night else "zoneColours"
    band_key = "nightZoneColourPresetIds" if night else "zoneColourPresetIds"
    fill_key, fill_link = TEXT_BACKGROUND_CHANNELS[night]
    for original in scene["elements"]:
        element = {**original}
        identity = element.get(link_key)
        element[colour_key] = selected.get(f"style:{identity}", element[colour_key])
        fill_style = f"style:{element.get(fill_link)}"
        if fill_style in selected:
            element[fill_key] = selected[fill_style]
        if element["source"] in ZONE_SOURCES:
            links = element.get(band_key, [identity] * 5)
            element[palette_key] = [selected.get(f"style:{link}", colour)
                                    for link, colour in zip(links, zone_colours(element, night=night))]
        rendered["elements"].append(element)
    return rendered


def validate_zone_colours(original, result, registry):
    for palette_key, links_key, base_link in (("zoneColours", "zoneColourPresetIds", "colourPresetId"),
                                               ("nightZoneColours", "nightZoneColourPresetIds", "nightColourPresetId")):
        if palette_key not in original and links_key not in original:
            continue
        palette = original.get(palette_key)
        night = palette_key == "nightZoneColours"
        if original["source"] not in ZONE_SOURCES or not isinstance(palette, list) or len(palette) != 5:
            raise ValueError("Zone charts need exactly five band colours per appearance.")
        result[palette_key] = [colour_value(value) for value in palette]
        if base_link in original and palette != [preset_colour(registry[original[base_link]], night)] * 5:
            raise ValueError("The chart bands must match their linked colour preset.")
        if links_key not in original:
            continue
        links = original[links_key]
        if not isinstance(links, list) or len(links) != 5:
            raise ValueError("Zone charts need exactly five band preset links.")
        for index, identity in enumerate(links):
            if identity is not None and (not isinstance(identity, str) or identity not in registry or
                                         palette[index] != preset_colour(registry[identity], night)):
                raise ValueError("Each chart band must match its linked colour preset.")
        result[links_key] = list(links)
