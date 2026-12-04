"""Atomic document edits and explicit application of native text defaults."""
import copy

from designer_model import validate_scene
from designer_typography import apply, element_settings, scene_text_defaults, scene_text_presets, text_defaults, text_presets, preset_settings, DATE_SOURCES, TEXT_SOURCES


def _target(scene, element_id):
    if not isinstance(element_id, str):
        raise ValueError("Choose an existing element.")
    for index, element in enumerate(scene["elements"]):
        if element["id"] == element_id:
            return index, element
    raise ValueError("Choose an existing element.")


def copy_element(scene, element_id):
    scene = validate_scene(scene)
    _, target = _target(scene, element_id)
    if len(scene["elements"]) >= 40:
        raise ValueError("A design can contain at most 40 elements.")
    identities = {element["id"] for element in scene["elements"]}
    suffix, count = "-copy", 2
    identity = target["id"][:64-len(suffix)] + suffix
    while identity in identities:
        suffix = f"-copy-{count}"
        identity = target["id"][:64-len(suffix)] + suffix
        count += 1
    edited = copy.deepcopy(scene)
    duplicate = copy.deepcopy(target)
    duplicate["id"] = identity
    duplicate.pop("activityId", None)
    duplicate.pop("moveTogether", None)
    options = duplicate.get("watchOptions")
    if options:
        options.pop("swaps", None)
        options.pop("hiddenSwaps", None)
        if not options:
            duplicate.pop("watchOptions")
    edited["elements"].append(duplicate)
    return validate_scene(edited)


def delete_element(scene, element_id):
    scene = validate_scene(scene)
    index, _ = _target(scene, element_id)
    edited = copy.deepcopy(scene)
    edited["elements"].pop(index)
    from designer_watch_options import remove_swap_reference
    remove_swap_reference(edited, element_id)
    for element in edited["elements"]:
        if element.get("activityId") == element_id:
            element.pop("activityId", None)
    return validate_scene(edited)


def set_text_defaults(scene, defaults):
    scene = validate_scene(scene)
    edited = copy.deepcopy(scene)
    edited["textDefaults"] = text_defaults(defaults)
    if "textPresets" in edited:
        presets = copy.deepcopy(edited["textPresets"])
        for preset in presets:
            if preset["id"] == edited["defaultTextPresetId"]:
                preset.update(edited["textDefaults"])
        edited = set_text_presets(edited, presets, edited["defaultTextPresetId"])
        edited["textDefaults"] = text_defaults(defaults)
    return validate_scene(edited)


def apply_text_defaults(scene, element_id):
    scene = validate_scene(scene)
    _, target = _target(scene, element_id)
    if target["source"] not in TEXT_SOURCES - {"secondsRing"}:
        raise ValueError("Choose a text element to apply the text defaults.")
    value = {**element_settings(target, scene["device"]), **scene_text_defaults(scene)}
    return apply(scene, element_id, value)


def set_text_presets(scene, presets, default_id):
    scene = validate_scene(scene)
    checked = text_presets(presets, default_id)
    edited = copy.deepcopy(scene)
    links = {element["id"]: element.pop("textPresetId") for element in edited["elements"] if "textPresetId" in element}
    edited.pop("textDefaults", None)
    edited.update(textPresets=checked, defaultTextPresetId=default_id)
    registry = {preset["id"]: preset for preset in checked}
    cache = {}
    for identity, preset_id in links.items():
        if preset_id not in registry:
            continue
        _, target = _target(edited, identity)
        numeric = preset_settings(registry[preset_id])
        if preset_settings(target["typography"]) != numeric:
            value = {**element_settings(target, scene["device"]), **numeric}
            edited = apply(edited, identity, value, cache=cache)
    for element in edited["elements"]:
        if links.get(element["id"]) in registry:
            element["textPresetId"] = links[element["id"]]
    return validate_scene(edited)


def apply_text_preset(scene, element_id, preset_id):
    scene = validate_scene(scene)
    _, target = _target(scene, element_id)
    if target["source"] not in TEXT_SOURCES:
        raise ValueError("Choose a text element to select a text preset.")
    if preset_id is None:
        edited = copy.deepcopy(scene)
        _target(edited, element_id)[1].pop("textPresetId", None)
        return validate_scene(edited)
    if not isinstance(preset_id, str):
        raise ValueError("Choose an existing named text preset.")
    preset = next((preset for preset in scene_text_presets(scene) if preset["id"] == preset_id), None)
    if preset is None:
        raise ValueError("Choose an existing named text preset.")
    value = {**element_settings(target, scene["device"]), **preset_settings(preset)}
    edited = copy.deepcopy(scene)
    _target(edited, element_id)[1].pop("textPresetId", None)
    edited = apply(edited, element_id, value)
    _target(edited, element_id)[1]["textPresetId"] = preset_id
    return validate_scene(edited)


def set_colour_presets(scene, presets):
    from designer_colours import TEXT_BACKGROUND_CHANNELS, colour_presets, preset_colour, set_channel
    scene = validate_scene(scene)
    checked = colour_presets(presets)
    registry = {preset["id"]: preset for preset in checked}
    edited = copy.deepcopy(scene)
    edited["colourPresets"] = checked
    for element in edited["elements"]:
        for appearance, link_key, band_links in (("day", "colourPresetId", "zoneColourPresetIds"),
                                                ("night", "nightColourPresetId", "nightZoneColourPresetIds")):
            night = appearance == "night"
            if link_key in element:
                identity = element[link_key]
                preset = registry.get(identity)
                if preset is None:
                    element.pop(link_key)
                else:
                    set_channel(element, appearance, preset_colour(preset, night), identity)
            for index, identity in enumerate(list(element.get(band_links, []))):
                if identity is not None:
                    preset = registry.get(identity)
                    set_channel(element, f"{appearance}:zone:{index}",
                                preset_colour(preset, night) if preset else None, identity if preset else None)
        for night, (background_key, link_key) in enumerate(TEXT_BACKGROUND_CHANNELS):
            if link_key in element:
                preset = registry.get(element[link_key])
                if preset is None:
                    element.pop(link_key)
                else:
                    element[background_key] = preset_colour(preset, night)
    return validate_scene(edited)


def set_element_colour(scene, element_id, channel, colour):
    from designer_colours import colour_value, set_channel
    scene = validate_scene(scene)
    checked = colour_value(colour)
    edited = copy.deepcopy(scene)
    _, target = _target(edited, element_id)
    set_channel(target, channel, checked)
    return validate_scene(edited)


def set_element_colour_preset(scene, element_id, channel, preset_id):
    return set_elements_colour_preset(scene, [element_id], channel, preset_id)


def set_elements_colour_preset(scene, element_ids, channel, preset_id):
    from designer_colours import colour_channel, preset_colour, set_channel
    if (not isinstance(element_ids, list) or not 1 <= len(element_ids) <= 40 or
            any(not isinstance(identity, str) for identity in element_ids) or len(set(element_ids)) != len(element_ids)):
        raise ValueError("Choose one or more distinct existing elements.")
    channels = ("day", "night") if channel == "both" else (channel,)
    for appearance in channels:
        colour_channel(appearance)
    edited = validate_scene(scene)
    targets = [_target(edited, identity)[1] for identity in element_ids]
    preset = None
    if preset_id is not None:
        if not isinstance(preset_id, str):
            raise ValueError("Choose an existing named colour preset.")
        preset = next((preset for preset in edited.get("colourPresets", []) if preset["id"] == preset_id), None)
        if preset is None:
            raise ValueError("Choose an existing named colour preset.")
    for appearance in channels:
        colour = preset_colour(preset, appearance.startswith("night")) if preset else None
        for target in targets:
            set_channel(target, appearance, colour, preset_id)
    return validate_scene(edited)
