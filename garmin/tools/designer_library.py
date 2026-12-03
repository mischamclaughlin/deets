"""Create Library layers and opt them into a watch swap as one scene edit."""

import designer_model as model
from designer_activity import ACTIVITY_GROUPS, ACTIVITY_SOURCES, ICON_MASKS, add_activity, validate_custom_icon
from designer_colours import WATCH_OPTION_LIMIT
from designer_typography import (
    CLOCK_SOURCES, DATE_SOURCES, add_data_text, add_date, add_divider, add_time, set_clock_source, set_date_source,
)
from designer_watch_options import GRAPH_MINIMUMS, swap_alternative_ids


DEVICE_TEXT = {"battery", "alarms", "label"}
LIBRARY_SOURCES = CLOCK_SOURCES | DATE_SOURCES | DEVICE_TEXT | ACTIVITY_SOURCES
_UNSPECIFIED = object()
_BOX_FIELDS = ("x", "y", "width", "height")


def add_library_element(scene, source, *, options=_UNSPECIFIED, arrange=None):
    """Dispatch each Library source through its normal native creation route."""
    if not isinstance(source, str) or source not in LIBRARY_SOURCES:
        raise ValueError("Choose a scene and a supported element to add.")
    if options is not _UNSPECIFIED:
        if source not in ACTIVITY_GROUPS:
            raise ValueError("Icon and graph options belong to an activity data value.")
        return add_activity(scene, source, options, **({"arrange": arrange} if arrange else {}))
    if source in ACTIVITY_SOURCES:
        return add_activity(scene, source)
    if source in DEVICE_TEXT:
        return add_data_text(scene, source)
    if source == "divider":
        return add_divider(scene)
    if source in DATE_SOURCES:
        edited = add_date(scene)
        return edited if source == "numericDate" else set_date_source(edited, edited["elements"][-1]["id"], source)
    edited = add_time(scene)
    return edited if source == "time" else set_clock_source(edited, edited["elements"][-1]["id"], source)


def _placed_replacement(element, anchor):
    kind = model.SOURCES[element["source"]]["kind"]
    anchor_kind = model.SOURCES[anchor["source"]]["kind"]
    if kind == anchor_kind and kind == "text":
        if element["width"] <= anchor["width"] and element["height"] <= anchor["height"]:
            box = {key: anchor[key] for key in _BOX_FIELDS}
            return {**element, **box, "align": anchor["align"], "boxSizing": "fixed"}
        # A wider reading keeps its full native size if the centred box fits.
        return {**element, "x": anchor["x"] + (anchor["width"] - element["width"]) // 2,
                "y": anchor["y"] + (anchor["height"] - element["height"]) // 2}
    graph = GRAPH_MINIMUMS.get(element["source"])
    if graph and anchor["source"] in GRAPH_MINIMUMS:
        if anchor["width"] >= graph["width"] and anchor["height"] >= graph["height"]:
            return {**element, **{key: anchor[key] for key in _BOX_FIELDS}}
    elif kind == anchor_kind and kind in {"icon", "ring"}:
        return {**element, **{key: anchor[key] for key in _BOX_FIELDS}}
    return element


def _inserted_layer(scene, source, anchor, icon=None):
    identities = {element["id"] for element in scene["elements"]}
    identity, suffix = source, 2
    while identity in identities:
        identity = f"{source}-{suffix}"
        suffix += 1
    layer = {"id": identity, "source": source, "font": "widget", "align": "centre",
             "colour": 0xdceccf, "nightColour": 0x8d99ae, "visible": "both"}
    if source == "areaFill":
        width, height = anchor["width"], anchor["height"]
        return {**layer, **{key: anchor[key] for key in _BOX_FIELDS},
                "areaFill": {"width": width, "height": height, "rectangles": [[0, 0, width, height]]}}
    size = model.DEVICES[scene["device"]]
    width, height = icon["width"], icon["height"]
    return {**layer, "x": (size - width) // 2, "y": (size - height) // 2,
            "width": width, "height": height, "icon": icon}


def _position_new_layers(scene, additions, references):
    """Keep the library placement if a requested position violates the native boundary."""
    for index, (element, anchor) in enumerate(zip(additions, references)):
        if anchor is None:
            continue
        placed = _placed_replacement(element, anchor)
        if placed == element:
            continue
        additions[index] = placed
        try:
            model.validate_scene({**scene, "elements": [*scene["elements"], *additions]})
        except ValueError:
            additions[index] = element


def add_swap(scene, anchor_id, *, source=_UNSPECIFIED, icon=_UNSPECIFIED):
    """Insert one replacement unit, preserve the original, and hide the new unit by default."""
    scene = model.validate_scene(scene)
    anchor = next((element for element in scene["elements"] if element["id"] == anchor_id), None)
    if (anchor is None or anchor_id in swap_alternative_ids(scene)
            or (anchor["source"] in ICON_MASKS and anchor.get("activityId"))):
        raise ValueError("Choose an existing Element swap layer. Linked icons use their data layer.")
    swaps = anchor.get("watchOptions", {}).get("swaps", [])
    if len(swaps) == WATCH_OPTION_LIMIT:
        raise ValueError("Choose up to eight alternative layers for Element swap.")

    anchor_icon = next((element for element in scene["elements"]
                        if element.get("activityId") == anchor_id and element["source"] in ICON_MASKS), None)
    paired = anchor_icon is not None and isinstance(source, str) and source in ACTIVITY_GROUPS
    slots = 2 if paired else 1
    if len(scene["elements"]) + slots > 40:
        raise ValueError(f"This addition needs {slots} element slots; a design can contain at most 40 elements.")

    if icon is not _UNSPECIFIED:
        replacement = _inserted_layer(scene, "customIcon", anchor, validate_custom_icon(icon))
        additions = [replacement]
        _position_new_layers(scene, additions, [anchor])
        edited = {**scene, "elements": [*scene["elements"], *additions]}
    elif source == "areaFill":
        replacement = _inserted_layer(scene, source, anchor)
        edited = {**scene, "elements": [*scene["elements"], replacement]}
    elif isinstance(source, str) and source in ACTIVITY_GROUPS:
        def arrange(current, additions):
            _position_new_layers(current, additions, [anchor, anchor_icon])
        edited = add_library_element(scene, source, options={"icon": paired}, arrange=arrange)
    else:
        added = add_library_element(scene, source)
        replacement = added["elements"][-1]
        additions = [replacement]
        _position_new_layers(scene, additions, [anchor])
        edited = {**added, "elements": [*added["elements"][:-1], *additions]}

    anchor = next(element for element in edited["elements"] if element["id"] == anchor_id)
    replacement_id = edited["elements"][len(scene["elements"])]["id"]
    options = anchor.setdefault("watchOptions", {})
    options["swaps"] = [*swaps, replacement_id]
    options["hiddenSwaps"] = [*options.get("hiddenSwaps", []), replacement_id]
    return model.validate_scene(edited)
