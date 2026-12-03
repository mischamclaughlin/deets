"""Bounded, local native glyph generation for editable watch typography."""
import base64
import copy
import hashlib
import json
import math
from pathlib import Path
import re
import subprocess
import tempfile
import struct

from designer_metrics import METRICS_BY_SOURCE

FONT_CATALOGUE = Path(__file__).resolve().parents[2] / "shared/watch-fonts.json"
FONT_DIRECTORY = Path(__file__).resolve().parents[1] / "fonts"
_font_families = json.loads(FONT_CATALOGUE.read_text())
_font_styles = [style for family in _font_families for style in family["styles"]]
INCLUDED_FONTS = {style["id"]: FONT_DIRECTORY / style["file"] for style in _font_styles}
FIXED_ADVANCE_FONTS = {style["id"] for style in _font_styles if style.get("fixedAdvance")}
RASTER_VERSION = "vector-native-coverage-v2"

CACHE = Path(tempfile.gettempdir()) / "deets-fonts-v1"
UPLOAD_FAMILY = re.compile(r"upload:[a-f0-9]{64}")
CODES = "0123456789:-?"
DIVIDER_CODES = CODES + "./|"
DIVIDER_SYMBOLS = {":", ".", "-", "/", "|"}
DATE_SOURCES = {"date", "numericDate", "weekday", "day", "month", "year"}
CLOCK_SOURCES = {"time", "timeSeconds", "hours", "minutes", "divider", "seconds", "secondsRing"}
DATA_SOURCES = {"heartRate", "steps", "weeklyWalk", "floors", "weeklyRun", "temperature",
                "highLow", "temperatureHigh", "temperatureLow", "sunriseSunset", "battery", "alarms", "label", "bodyBattery", "stress", "recoveryTime", "rainChance", "wind"}
DATA_SOURCES.update(METRICS_BY_SOURCE)
TEXT_SOURCES = CLOCK_SOURCES | DATE_SOURCES | DATA_SOURCES
DATA_CODES = "0123456789-./:%?°ABCDEFGHIJKLMNOPQRSTUVWXYZ"
LABEL_CODES = "".join(chr(code) for code in range(33, 127)) + "°"
DATE_CODES = "0123456789/ABCDEFGHIJKLMNOPQRSTUVWXYZ?"
WEEKDAYS = ("SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT")
MONTHS = ("JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC")


class UploadedFontUnavailable(ValueError):
    def __init__(self, family, message):
        super().__init__(f"{message} Re-upload the original font file.")
        self.family = family


def family_setting(family):
    if not isinstance(family, str) or (family not in INCLUDED_FONTS and not UPLOAD_FAMILY.fullmatch(family)):
        raise ValueError("Choose an included font or upload a TTF/OTF font.")
    return family


def inherits(element):
    return element.get("inheritFont", element.get("source") in CLOCK_SOURCES and "typography" not in element)


def element_settings(element, device):
    if "typography" in element:
        return dict(element["typography"])
    from designer_model import font_pack
    height = (font_pack(device)["fonts"][element["font"]]["height"]
              if element["source"] == "secondsRing" or element.get("boxSizing") in ("fixed", "hug") else element["height"])
    return {"family": "widget" if element["font"] in {"widget", "date"} else "time",
        "size": height, "thickness": 0, "width": 100, "letterSpacing": 1}


def settings(value):
    if not isinstance(value, dict) or set(value) != {"family", "size", "thickness", "width", "letterSpacing"}:
        raise ValueError("Choose a font, size, thickness, width and letter spacing.")
    family_setting(value["family"])
    for field, low, high in (("size", 12, 160), ("thickness", -2, 6), ("width", 50, 200), ("letterSpacing", -4, 24)):
        if type(value[field]) is not int or not low <= value[field] <= high:
            raise ValueError(f"Typography {field} must be an integer from {low} to {high}.")
    return dict(value)


def text_defaults(value):
    if not isinstance(value, dict) or set(value) != {"size", "thickness", "width", "letterSpacing"}:
        raise ValueError("Choose default size, thickness, width and letter spacing.")
    checked = settings({"family": "time", **value})
    return {key: checked[key] for key in value}


def text_presets(value, default_id):
    if not isinstance(value, list) or not 0 <= len(value) <= 20:
        raise ValueError("Keep at most 20 named text presets.")
    presets, identities, names = [], set(), set()
    for original in value:
        if not isinstance(original, dict) or set(original) != {"id", "name", "size", "thickness", "width", "letterSpacing"}:
            raise ValueError("Each text preset needs an identifier, name and numeric typography settings.")
        identity, name = original["id"], original["name"]
        if not isinstance(identity, str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,63}", identity) or identity in identities:
            raise ValueError("Each text preset needs a unique valid identifier.")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 40 or name.strip().casefold() in names:
            raise ValueError("Give each text preset a unique name from 1 to 40 characters.")
        identities.add(identity)
        names.add(name.strip().casefold())
        presets.append({"id": identity, "name": name.strip(), **text_defaults({key: original[key] for key in ("size", "thickness", "width", "letterSpacing")})})
    if not presets and default_id is None:
        return presets
    if not isinstance(default_id, str) or default_id not in identities:
        raise ValueError("Choose an existing text preset as the default for new text.")
    return presets


def preset_settings(preset):
    return {key: preset[key] for key in ("size", "thickness", "width", "letterSpacing")}


def scene_text_defaults(scene):
    if "textDefaults" in scene:
        return text_defaults(scene["textDefaults"])
    from designer_model import font_pack
    return {"size": font_pack(scene["device"])["fonts"]["time"]["height"],
            "thickness": 0, "width": 100, "letterSpacing": 1}


def scene_text_presets(scene):
    if "textPresets" in scene:
        return text_presets(scene["textPresets"], scene.get("defaultTextPresetId"))
    return []


def _magick(arguments, data=None):
    try:
        return subprocess.check_output(["magick", "-limit", "memory", "64MiB", "-limit", "map", "64MiB", "-limit", "disk", "64MiB", "-limit", "width", "4096", "-limit", "height", "2048", *arguments], input=data, stderr=subprocess.DEVNULL, timeout=8)
    except (OSError, subprocess.SubprocessError):
        raise ValueError("This font could not be rasterised. Choose a supported TTF or OTF font.") from None


def _raw(image):
    width, height = struct.unpack(">II", image[16:24])
    if not 0 < width <= 4096 or not 0 < height <= 2048:
        raise ValueError("The generated font dimensions exceed the local limit.")
    raw = _magick(["png:-", "-alpha", "extract", "-depth", "8", "gray:-"], image)
    if len(raw) != width * height:
        raise ValueError("The font raster has unexpected dimensions.")
    return width, height, raw


def _resize(rows, width, height):
    old_height, old_width = len(rows), len(rows[0])
    return [[rows[min(old_height - 1, y * old_height // height)][min(old_width - 1, x * old_width // width)]
             for x in range(width)] for y in range(height)]


def _morph(rows, amount):
    if not amount:
        return rows
    radius = abs(amount)
    operation = max if amount > 0 else min
    height, width = len(rows), len(rows[0])
    horizontal = [[operation(rows[y][xx] if 0 <= xx < width else 0 for xx in range(x-radius, x+radius+1))
                   for x in range(width)] for y in range(height)]
    return [[operation(horizontal[yy][x] if 0 <= yy < height else 0 for yy in range(y-radius, y+radius+1))
             for x in range(width)] for y in range(height)]


def _source_font(family):
    source_hash = family.removeprefix("upload:") if family.startswith("upload:") else None
    path = CACHE / f"{source_hash}.font" if source_hash else INCLUDED_FONTS[family]
    try:
        if not path.is_file() or path.stat().st_size > 5 * 1024 * 1024:
            raise OSError("Font is missing or exceeds the local size limit.")
        data = path.read_bytes()
    except OSError:
        if source_hash:
            raise UploadedFontUnavailable(family, "This font is unavailable.") from None
        raise ValueError("This font is unavailable. Restore the included font.") from None
    identity = hashlib.sha256(data).hexdigest()
    if data[:4] not in (b"\x00\x01\x00\x00", b"OTTO") or (source_hash and identity != source_hash):
        if source_hash:
            raise UploadedFontUnavailable(family, "The uploaded font is invalid or has changed.")
        raise ValueError("The included font is invalid or has changed. Restore the included font.")
    return path, identity


def _vector_cells(path, codes, pointsize):
    """Render every character on a shared baseline, without resizing its pixels."""
    extent = pointsize * 2 + 8
    x, baseline = pointsize // 4 + 2, pointsize * 3 // 2 + 2
    arguments = []
    for char in codes:
        arguments.extend(["(", "-size", f"{extent}x{extent}", "xc:none", "-font", str(path),
                          "-pointsize", str(pointsize), "-antialias", "-fill", "white",
                          "-annotate", f"+{x}+{baseline}", char.replace("\\", "\\\\"), ")"])
    raw = _magick([*arguments, "-alpha", "extract", "-depth", "8", "gray:-"])
    stride = extent * extent
    if len(raw) != stride * len(codes):
        raise ValueError("The font raster has unexpected dimensions.")
    cells, top, bottom = {}, extent, 0
    for index, char in enumerate(codes):
        frame = raw[index * stride:(index + 1) * stride]
        points = [(offset % extent, offset // extent) for offset, alpha in enumerate(frame) if alpha >= 9]
        if not points:
            raise ValueError("This font has no visible ink for a required character; increase its size.")
        left, right = min(xx for xx, _ in points), max(xx for xx, _ in points) + 1
        upper, lower = min(yy for _, yy in points), max(yy for _, yy in points) + 1
        if left == 0 or right == extent or upper == 0 or lower == extent:
            raise ValueError("This font exceeds the local glyph bounds.")
        cells[char] = [[((frame[yy * extent + xx] + 8) // 17) * 17 for xx in range(left, right)] for yy in range(extent)]
        top, bottom = min(top, upper), max(bottom, lower)
    return {char: rows[top:bottom] for char, rows in cells.items()}, bottom - top


def _native_cells(path, codes, height):
    """Choose a vector point size that fits the requested shared native ink height."""
    pointsize, tried, best = max(1, height), set(), None
    for _ in range(16):
        if pointsize in tried or not 1 <= pointsize <= 640:
            break
        tried.add(pointsize)
        cells, actual = _vector_cells(path, codes, pointsize)
        if actual <= height and (best is None or actual > best[0]):
            best = actual, cells
        if actual == height:
            return cells
        step = max(1, math.ceil(abs(height - actual) * pointsize / actual))
        pointsize += step if actual < height else -step
    if best is None:
        raise ValueError("This font cannot fit the requested native size.")
    return best[1]


def generate(device, value, *, divider=False, date=False, data=False, label=False, expected_key=None):
    from designer_model import DEVICES, _png_rgba
    if device not in DEVICES:
        raise ValueError("Choose a supported watch model.")
    value = settings(value)
    codes = LABEL_CODES if label else DATA_CODES if data else DATE_CODES if date else DIVIDER_CODES if divider else CODES
    path, source_hash = _source_font(value["family"])
    signature = {"rasteriser": RASTER_VERSION, "sourceHash": source_hash, "device": device,
                 "typography": value, "codes": codes}
    lookup = CACHE / (hashlib.sha256(json.dumps(signature, sort_keys=True).encode()).hexdigest() + ".lookup")
    if expected_key is None and lookup.is_file() and lookup.stat().st_size <= 80:
        key = lookup.read_text()
        try:
            cached = load(key, device)
            if all(cached.get(field) == signature[field] for field in ("rasteriser", "sourceHash", "typography", "codes")):
                cached["image"] = base64.b64encode(cached["image"]).decode()
                return key, cached
        except (ValueError, OSError, KeyError):
            pass
    # Synthetic thickness gets its own native pixels; no vertical bitmap scaling.
    ink_height = value["size"] - 2 * value["thickness"]
    if ink_height < 1:
        raise ValueError("These settings remove every font stroke; increase size or reduce thickness.")
    cells = _native_cells(path, codes, ink_height)
    pad = max(0, value["thickness"])
    transformed = {}
    for char, rows in cells.items():
        if value["width"] != 100:
            rows = _resize(rows, max(1, round(len(rows[0]) * value["width"] / 100)), len(rows))
        if pad:
            width = len(rows[0])
            rows = [[0] * (width + 2 * pad) for _ in range(pad)] + [
                [0] * pad + row + [0] * pad for row in rows] + [
                [0] * (width + 2 * pad) for _ in range(pad)]
        transformed[char] = _morph(rows, value["thickness"])
    points = [(y, x) for rows in transformed.values() for y, row in enumerate(rows) for x, ink in enumerate(row) if ink]
    if not points:
        raise ValueError("These settings remove every font stroke; increase thickness or size.")
    top, bottom = min(y for y, _ in points), max(y for y, _ in points) + 1
    if bottom - top > value["size"]:
        raise ValueError("This font cannot fit the requested native size.")
    glyph_rows = {}
    for char, rows in transformed.items():
        rows = rows[top:bottom]
        ink = [(x, y) for y, row in enumerate(rows) for x, on in enumerate(row) if on]
        if not ink:
            raise ValueError("These settings remove a required text character; increase thickness or size.")
        left, right = min(x for x, _ in ink), max(x for x, _ in ink) + 1
        upper, lower = min(y for _, y in ink), max(y for _, y in ink) + 1
        glyph_rows[char] = (upper, [row[left:right] for row in rows[upper:lower]])
    atlas_width = sum(len(rows[0]) + 1 for _, rows in glyph_rows.values())
    if atlas_width > 4096:
        raise ValueError("This font is too wide; reduce size or width.")
    # Keep equal advances after cropping the bearings off the rasterised glyphs.
    # The original families retain their historic spacing for saved designs.
    cell_width = (max(len(rows[0]) for _, rows in glyph_rows.values())
                  if value["family"] in FIXED_ADVANCE_FONTS else None)
    pixels = bytearray(atlas_width * value["size"] * 4)
    glyphs, cursor = {}, 0
    for char, (offset, rows) in glyph_rows.items():
        width, height = len(rows[0]), len(rows)
        advance_width = cell_width if cell_width is not None else width
        glyphs[str(ord(char))] = {"x": cursor, "y": offset, "width": width, "height": height,
                                 "xoffset": (advance_width - width) // 2, "yoffset": offset,
                                 "xadvance": max(1, advance_width + value["letterSpacing"])}
        for y, row in enumerate(rows):
            for x, ink in enumerate(row):
                if ink:
                    start = ((y + offset) * atlas_width + cursor + x) * 4
                    pixels[start:start+4] = bytes((255, 255, 255, ink))
        cursor += width + 1
    if date or data or label:
        space_width = cell_width if cell_width is not None else round(value["size"] / 3)
        glyphs["32"] = {"x": 0, "y": 0, "width": 0, "height": 0, "xoffset": 0, "yoffset": 0,
                        "xadvance": max(1, space_width + value["letterSpacing"])}
    font = {"height": value["size"], "atlasWidth": atlas_width, "atlasHeight": value["size"], "glyphs": glyphs, "label": "Custom text", "inkBounds": True, "coverageBits": 4}
    image = _png_rgba(atlas_width, value["size"], pixels)
    record = {"font": font, "image": base64.b64encode(image).decode(), "typography": value, "device": device,
              "rasteriser": RASTER_VERSION, "sourceHash": source_hash, "codes": codes}
    content = json.dumps(record, sort_keys=True, separators=(",", ":")).encode()
    identity = hashlib.sha256(content).hexdigest()
    key = f"generated:{identity}"
    if expected_key is not None and key != expected_key:
        raise ValueError("The regenerated font does not match the saved design’s font.")
    CACHE.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=CACHE, delete=False) as temporary:
        temporary.write(content)
        temporary_path = Path(temporary.name)
    temporary_path.replace(CACHE / f"{identity}.json")
    with tempfile.NamedTemporaryFile(dir=CACHE, mode="w", delete=False) as temporary:
        temporary.write(key)
        temporary_path = Path(temporary.name)
    temporary_path.replace(lookup)
    return key, record


def load(key, device):
    if not isinstance(key, str) or not re.fullmatch(r"generated:[a-f0-9]{64}", key):
        raise ValueError("Choose a supported native font.")
    path = CACHE / f"{key.split(':')[1]}.json"
    if not path.is_file() or path.stat().st_size > 2_000_000:
        raise ValueError("This generated font is unavailable; apply its typography again.")
    content = path.read_bytes()
    if hashlib.sha256(content).hexdigest() != key.split(":")[1]:
        raise ValueError("The generated font changed; apply its typography again.")
    record = json.loads(content)
    if record["device"] != device:
        raise ValueError("Regenerate this font for the selected watch.")
    settings(record["typography"])
    record["image"] = base64.b64decode(record["image"], validate=True)
    return record


def _clock_values(source, symbol=":"):
    if source == "divider":
        return (symbol,)
    if source == "timeSeconds":
        return (f"{hour:02d}:{minute:02d}:{second:02d}" for hour in range(24) for minute in range(60) for second in range(60))
    if source == "hours":
        return (f"{hour:02d}" for hour in range(24))
    if source in {"minutes", "seconds"}:
        return (f"{minute:02d}" for minute in range(60))
    return (f"{hour:02d}:{minute:02d}" for hour in range(24) for minute in range(60))


def _date_width(font, source):
    """Reserve every live date, with bounded component choices rather than years of dates."""
    days = tuple(str(day) for day in range(1, 32))
    padded_days = tuple(f"{day:02d}" for day in range(1, 32))
    months = tuple(f"{month:02d}" for month in range(1, 13))
    digits = tuple("0123456789")
    choices = {
        "numericDate": (padded_days, ("/",), months, ("/",), digits, digits),
        "date": (WEEKDAYS, (" ",), days, (" ",), MONTHS, (" ",), digits, digits, digits, digits),
        "weekday": (WEEKDAYS,), "day": (days,), "month": (MONTHS,),
        "year": (digits, digits, digits, digits),
    }[source]
    advance, right = 0, 0
    for alternatives in choices:
        max_advance, max_right = 0, 0
        for text in alternatives:
            pen, edge = 0, 0
            for char in text:
                glyph = font["glyphs"][str(ord(char))]
                edge = max(edge, pen + glyph["xoffset"] + glyph["width"])
                pen += glyph["xadvance"]
            max_advance = max(max_advance, pen)
            max_right = max(max_right, edge)
        right = max(right, advance + max_right)
        advance += max_advance
    return right if font.get("inkBounds", False) else max(0, advance - 1)


def _clock_width(font, source, symbol=":", seconds_size="full"):
    """Reserve the widest live value using the renderer's exact measurement rule."""
    if source in DATE_SOURCES:
        return _date_width(font, source)
    def text_width(text):
        glyphs = [font["glyphs"][str(ord(char))] for char in text]
        if not font.get("inkBounds", False):
            return max(0, sum(glyph["xadvance"] for glyph in glyphs) - 1)
        pen, right = 0, 0
        for glyph in glyphs:
            right = max(right, pen + glyph["xoffset"] + glyph["width"])
            pen += glyph["xadvance"]
        return right
    if source == "timeSeconds":
        from designer_seconds import HALF_CODE_OFFSET
        def tail(text):
            return "".join(chr(ord(char) + HALF_CODE_OFFSET) for char in text) if seconds_size == "half" else text
        components = ([f"{hour:02d}" for hour in range(24)], [":"],
                      [f"{minute:02d}" for minute in range(60)], [tail(":")],
                      [tail(f"{second:02d}") for second in range(60)])
        advance, right = 0, 0
        for choices in components:
            maximum_advance = 0
            maximum_right = 0
            for text in choices:
                pen, edge = 0, 0
                for char in text:
                    glyph = font["glyphs"][str(ord(char))]
                    edge = max(edge, pen + glyph["xoffset"] + glyph["width"])
                    pen += glyph["xadvance"]
                maximum_advance = max(maximum_advance, pen)
                maximum_right = max(maximum_right, edge)
            right = max(right, advance + maximum_right)
            advance += maximum_advance
        return right if font.get("inkBounds", False) else max(0, advance - 1)
    return max(text_width(text) for text in _clock_values(source, symbol))


def _clock_target(scene, element_id):
    target = next((element for element in scene["elements"] if element["id"] == element_id), None)
    if not target or target["source"] not in TEXT_SOURCES:
        raise ValueError("Select a text element to edit its text settings.")
    return target


def _fit_clock(scene, element_id, metrics, *, validate=True, **changes):
    from designer_model import validate_scene
    edited = copy.deepcopy(scene)
    element = _clock_target(edited, element_id)
    source = changes.get("source", element["source"])
    if source == "secondsRing":
        element.pop("boxSizing", None)
        from designer_colours import TEXT_BACKGROUND_CHANNELS
        for channel in TEXT_BACKGROUND_CHANNELS:
            for key in channel:
                element.pop(key, None)
        element.pop("verticalAlign", None)
        if element["source"] != "secondsRing":
            from designer_model import DEVICES
            size = DEVICES[scene["device"]]
            element.update(x=0, y=0, width=size, height=size)
        element.update(**changes)
    elif element.get("boxSizing") != "fixed":
        from designer_model import scene_font_pack, hugging_element, SOURCES
        element.update(**changes, boxSizing="hug")
        future_metrics = scene_font_pack(edited)["fonts"][element["font"]]
        sample = (element.get("dividerSymbol", ":") if source == "divider" else
                  element.get("text", "EPIX CANVAS") if source == "label" else SOURCES[source]["sample"])
        fitted, _, _ = hugging_element(str(sample), element, future_metrics)
        element.update(**fitted)
    elif element.get("boxSizing") == "fixed":
        # Manual boxes own their geometry independently of glyph dimensions.
        # Font refresh, presets and format edits must not silently resize them.
        element.update(**changes)
    if not validate:
        return edited
    try:
        return validate_scene(edited)
    except ValueError as error:
        raise ValueError("This text setting does not fit at the element's position inside the watch boundary. Reduce size or width, or move it towards the centre.") from error


def fit_text_box(scene, element_id):
    """Hug the preview text ink and retain a live content-fitting mode."""
    from designer_model import validate_scene, scene_font_pack
    scene = validate_scene(scene)
    target = _clock_target(scene, element_id)
    if target["source"] == "secondsRing":
        raise ValueError("Select a text element to fit its box.")
    edited = copy.deepcopy(scene)
    _clock_target(edited, element_id)["boxSizing"] = "hug"
    metrics = scene_font_pack(scene)["fonts"][target["font"]]
    return _fit_clock(edited, element_id, metrics)


def set_clock_source(scene, element_id, source):
    """Change the shown clock component while preserving its font and centre."""
    from designer_model import validate_scene, scene_font_pack
    if not isinstance(source, str) or source not in {"time", "timeSeconds", "hours", "minutes", "seconds", "secondsRing"}:
        raise ValueError("Choose HH:MM, HH:MM:SS, hours only, minutes only, seconds or an outer ring.")
    scene = validate_scene(scene)
    target = next((element for element in scene["elements"] if element["id"] == element_id), None)
    if not target or target["source"] not in CLOCK_SOURCES - {"divider"}:
        raise ValueError("Select a time element; dividers are independent Library elements.")
    font = scene_font_pack(scene)["fonts"][target["font"]]
    from designer_watch_options import SECONDS_SOURCES
    if source not in SECONDS_SOURCES and "watchOptions" in target:
        target["watchOptions"].pop("seconds", None)
        if not target["watchOptions"]:
            target.pop("watchOptions")
    return _fit_clock(scene, element_id, font, source=source)


def apply(scene, element_id, value, *, cache=None):
    from designer_model import validate_scene
    scene = validate_scene(scene)
    target = _clock_target(scene, element_id)
    value = settings(value)
    inherited = inherits(target)
    if inherited:
        value["family"] = scene.get("fontFamily", "time")
    if "textPresetId" in target and preset_settings(value) != preset_settings(target["typography"]):
        target.pop("textPresetId")
    signature = (target["source"], tuple(sorted(value.items())))
    if cache is not None and signature in cache:
        key, record = cache[signature]
    else:
        key, record = generate(scene["device"], value, divider=target["source"] == "divider", date=target["source"] in DATE_SOURCES,
                               data=target["source"] in DATA_SOURCES, label=target["source"] == "label")
        if cache is not None:
            cache[signature] = key, record
    return _fit_clock(scene, element_id, record["font"], font=key, typography=value, inheritFont=inherited)


def apply_selection(scene, element_ids, changes):
    """Merge only the edited properties into each element's existing typography."""
    from designer_model import validate_scene
    if (not isinstance(element_ids, list) or not 1 <= len(element_ids) <= 40
            or any(not isinstance(identity, str) for identity in element_ids)
            or len(set(element_ids)) != len(element_ids)):
        raise ValueError("Choose one or more distinct text elements.")
    if not isinstance(changes, dict) or not changes or changes.keys() - {"family", "size", "thickness", "width", "letterSpacing"}:
        raise ValueError("Choose valid typography settings.")
    scene = validate_scene(scene)
    targets = [_clock_target(scene, identity) for identity in element_ids]
    if any(target["source"] == "secondsRing" for target in targets):
        raise ValueError("The outer seconds ring uses its own size control.")
    cache = {}
    for target in targets:
        original = element_settings(target, scene["device"])
        value = {**original, **changes}
        settings(value)
        if value != original:
            scene = apply(scene, target["id"], value, cache=cache)
    return scene


def add_time(scene):
    """Create a fresh clock using native metrics without copying another clock's state."""
    from designer_model import validate_scene, font_pack, DEVICES
    scene = validate_scene(scene)
    if len(scene["elements"]) >= 40:
        raise ValueError("A design can contain at most 40 elements.")
    font = font_pack(scene["device"])["fonts"]["time"]
    key, value = "time", None
    if "textDefaults" in scene or scene.get("fontFamily", "time") != "time":
        value = {"family": scene.get("fontFamily", "time"), **scene_text_defaults(scene)}
        key, record = generate(scene["device"], value)
        font = record["font"]
    width, height = _clock_width(font, "time"), font["height"]
    size = DEVICES[scene["device"]]
    identifiers = {element["id"] for element in scene["elements"]}
    identity, index = "time", 2
    while identity in identifiers:
        identity = f"time-{index}"
        index += 1
    edited = copy.deepcopy(scene)
    edited["elements"].append({
        "id": identity, "source": "time", "font": key, "inheritFont": True,
        **({"typography": value} if value else {}),
        "x": size // 2 - width // 2, "y": size // 2 - height // 2,
        "width": width, "height": height, "align": "centre",
        "colour": 0xdceccf, "nightColour": 0x8d99ae, "visible": "both",
    })
    try:
        return _fit_clock(edited, identity, font)
    except ValueError as error:
        raise ValueError("A new time element cannot fit inside this boundary. Reduce the edge clearance first.") from error


def set_watch_font(scene, family):
    """Resolve every inheriting clock in one atomic scene edit."""
    from designer_model import validate_scene
    scene = validate_scene(scene)
    family = family_setting(family)
    edited = copy.deepcopy(scene)
    edited["fontFamily"] = family
    generated = {}
    if family.startswith("upload:"):
        # Validate even a watch with no inheritors before accepting its default.
        value = {"family": family, "size": 88, "thickness": 0, "width": 100, "letterSpacing": 1}
        generated[(False, False, tuple(sorted(value.items())))] = generate(scene["device"], value)
    for element in scene["elements"]:
        if element["source"] not in TEXT_SOURCES or not inherits(element):
            continue
        value = {**element_settings(element, scene["device"]), "family": family}
        signature = (element["source"], tuple(sorted(value.items())))
        if signature not in generated:
            generated[signature] = generate(scene["device"], value, divider=element["source"] == "divider", date=element["source"] in DATE_SOURCES,
                                                      data=element["source"] in DATA_SOURCES, label=element["source"] == "label")
        key, record = generated[signature]
        edited = _fit_clock(edited, element["id"], record["font"], validate=False,
                            font=key, typography=value, inheritFont=True)
    try:
        return validate_scene(edited)
    except ValueError as error:
        raise ValueError("This watch font does not fit every inheriting element. Reduce its size or width, or move it towards the centre.") from error


def set_inheritance(scene, element_id, inherit):
    from designer_model import validate_scene
    if type(inherit) is not bool:
        raise ValueError("Choose whether to inherit the watch font.")
    scene = validate_scene(scene)
    target = _clock_target(scene, element_id)
    edited = copy.deepcopy(scene)
    _clock_target(edited, element_id)["inheritFont"] = inherit
    if not inherit:
        return validate_scene(edited)
    value = {**element_settings(target, scene["device"]), "family": scene.get("fontFamily", "time")}
    key, record = generate(scene["device"], value, divider=target["source"] == "divider", date=target["source"] in DATE_SOURCES,
                               data=target["source"] in DATA_SOURCES, label=target["source"] == "label")
    return _fit_clock(edited, element_id, record["font"], font=key, typography=value, inheritFont=True)


def add_divider(scene):
    """Create a separate centred divider with the watch's current family."""
    from designer_model import validate_scene, DEVICES
    scene = validate_scene(scene)
    if len(scene["elements"]) >= 40:
        raise ValueError("A design can contain at most 40 elements.")
    value = {"family": scene.get("fontFamily", "time"), **scene_text_defaults(scene)}
    key, record = generate(scene["device"], value, divider=True)
    width, height = _clock_width(record["font"], "divider"), record["font"]["height"]
    size = DEVICES[scene["device"]]
    identifiers = {element["id"] for element in scene["elements"]}
    identity, index = "divider", 2
    while identity in identifiers:
        identity = f"divider-{index}"
        index += 1
    edited = copy.deepcopy(scene)
    edited["elements"].append({"id": identity, "source": "divider", "font": key,
        "inheritFont": True, "typography": value, "dividerSymbol": ":", "dividerPosition": "middle",
        "x": size//2-width//2, "y": size//2-height//2, "width": width, "height": height,
        "align": "centre", "colour": 0xdceccf, "nightColour": 0x8d99ae, "visible": "both"})
    return _fit_clock(edited, identity, record["font"])


def set_divider_symbol(scene, element_id, symbol):
    from designer_model import validate_scene, scene_font_pack
    if not isinstance(symbol, str) or symbol not in DIVIDER_SYMBOLS:
        raise ValueError("Choose colon, dot, dash, slash or vertical bar for the divider.")
    scene = validate_scene(scene)
    target = _clock_target(scene, element_id)
    if target["source"] != "divider":
        raise ValueError("Select a divider element to change its symbol.")
    font = scene_font_pack(scene)["fonts"][target["font"]]
    changes = {"dividerSymbol": symbol}
    if str(ord(symbol)) not in font["glyphs"]:
        value = element_settings(target, scene["device"])
        if inherits(target):
            value["family"] = scene.get("fontFamily", "time")
        key, record = generate(scene["device"], value, divider=True)
        font = record["font"]
        changes.update(font=key, typography=value, inheritFont=inherits(target))
    return _fit_clock(scene, element_id, font, **changes)


def set_seconds_size(scene, element_id, size):
    from designer_model import validate_scene, scene_font_pack
    if not isinstance(size, str) or size not in {"full", "half"}:
        raise ValueError("Choose full or half size for seconds.")
    scene = validate_scene(scene)
    target = _clock_target(scene, element_id)
    if target["source"] != "timeSeconds":
        raise ValueError("Select an HH:MM:SS element to change its seconds size.")
    metrics = scene_font_pack(scene)["fonts"][target["font"]]
    return _fit_clock(scene, element_id, metrics, secondsSize=size)


def add_date(scene):
    """Create a small independent numeric date with all format glyphs available."""
    from designer_model import validate_scene, DEVICES
    scene = validate_scene(scene)
    if len(scene["elements"]) >= 40:
        raise ValueError("A design can contain at most 40 elements.")
    value = {"family": scene.get("fontFamily", "time"), "size": 24, "thickness": 0, "width": 100, "letterSpacing": 1}
    key, record = generate(scene["device"], value, date=True)
    size = DEVICES[scene["device"]]
    width, height = _date_width(record["font"], "numericDate"), record["font"]["height"]
    identities = {element["id"] for element in scene["elements"]}
    identity, suffix = "date", 2
    while identity in identities:
        identity = f"date-{suffix}"
        suffix += 1
    edited = copy.deepcopy(scene)
    edited["elements"].append({"id": identity, "source": "numericDate", "font": key,
        "typography": value, "inheritFont": False,
        "x": size//2-width//2, "y": size//2-height//2, "width": width, "height": height,
        "align": "centre", "colour": 0xdceccf, "nightColour": 0x8d99ae, "visible": "both"})
    try:
        return _fit_clock(edited, identity, record["font"])
    except ValueError as error:
        raise ValueError("A new date element cannot fit inside this boundary. Reduce the edge clearance first.") from error


def set_date_source(scene, element_id, source):
    from designer_model import validate_scene, scene_font_pack
    if not isinstance(source, str) or source not in DATE_SOURCES:
        raise ValueError("Choose a numeric date, full date, weekday, day, month or year.")
    scene = validate_scene(scene)
    target = _clock_target(scene, element_id)
    if target["source"] not in DATE_SOURCES:
        raise ValueError("Select a date element to change its format.")
    font = scene_font_pack(scene)["fonts"][target["font"]]
    changes = {"source": source}
    if any(str(ord(char)) not in font["glyphs"] for char in DATE_CODES + " "):
        value = element_settings(target, scene["device"])
        if inherits(target):
            value["family"] = scene.get("fontFamily", "time")
        key, record = generate(scene["device"], value, date=True)
        font = record["font"]
        changes.update(font=key, typography=value, inheritFont=inherits(target))
    return _fit_clock(scene, element_id, font, **changes)


def _prepare_generated_fonts(scene):
    """Restore missing or damaged masks and replace retired Roboto references."""
    elements = scene.get("elements") if isinstance(scene, dict) else None
    if not isinstance(elements, list) or len(elements) > 40 or not isinstance(scene.get("device"), str):
        return scene
    if scene.get("fontFamily") == "garmin":
        scene = {**scene, "fontFamily": "time"}
    updated = []
    for element in elements:
        value = element.get("typography") if isinstance(element, dict) else None
        family = value.get("family") if isinstance(value, dict) else None
        if not isinstance(family, str) or (family not in INCLUDED_FONTS and family != "garmin" and not UPLOAD_FAMILY.fullmatch(family)):
            updated.append(element)
            continue
        source, font = element.get("source"), element.get("font")
        if (not isinstance(source, str) or source not in TEXT_SOURCES or not isinstance(font, str)
                or not re.fullmatch(r"generated:[a-f0-9]{64}", font)):
            updated.append(element)
            continue
        expected_key = None
        if family == "garmin":
            value = {**value, "family": "time"}
        else:
            try:
                load(font, scene["device"])
            except (ValueError, OSError, KeyError, TypeError):
                # Missing bundled masks can still be migrated to the current rasteriser.
                if UPLOAD_FAMILY.fullmatch(family) or (CACHE / f"{font.split(':')[1]}.json").exists():
                    expected_key = font
            else:
                updated.append(element)
                continue
        key, _ = generate(scene["device"], value, divider=source == "divider", date=source in DATE_SOURCES,
                          data=source in DATA_SOURCES, label=source == "label", expected_key=expected_key)
        element = {**element, "font": key, "typography": value}
        if family == "garmin" and source != "secondsRing":
            element.setdefault("boxSizing", "hug")
        updated.append(element)
    return {**scene, "elements": updated}


def refresh_fonts(scene):
    """Upgrade editable text atomically while preserving its settings and centre."""
    from designer_model import validate_scene
    scene = validate_scene(_prepare_generated_fonts(scene))
    if "fontFamily" not in scene:
        scene = set_watch_font(scene, "time")
    edited, cache = copy.deepcopy(scene), {}
    for element in scene["elements"]:
        if element["source"] in TEXT_SOURCES and (element["source"] not in DATA_SOURCES or "typography" in element or element.get("inheritFont") is True):
            edited = apply(edited, element["id"], element_settings(element, scene["device"]), cache=cache)
    return edited


def add_data_text(scene, source):
    """Add device data or a literal label using the same native text boundary."""
    from designer_model import validate_scene, DEVICES
    if source not in {"battery", "alarms", "label", "bodyBattery", "stress", "recoveryTime", "rainChance", "wind"}:
        raise ValueError("Choose battery, alarms or custom text.")
    scene = validate_scene(scene)
    if len(scene["elements"]) >= 40:
        raise ValueError("A design can contain at most 40 elements.")
    value = {"family": scene.get("fontFamily", "time"), "size": 24,
             "thickness": 0, "width": 100, "letterSpacing": 1}
    key, record = generate(scene["device"], value, data=True, label=source == "label")
    size = DEVICES[scene["device"]]
    identities = {element["id"] for element in scene["elements"]}
    identity, suffix = source, 2
    while identity in identities:
        identity = f"{source}-{suffix}"
        suffix += 1
    edited = copy.deepcopy(scene)
    edited["elements"].append({"id": identity, "source": source, "font": key,
        "typography": value, "inheritFont": False,
        "x": size // 2, "y": size // 2 - value["size"] // 2,
        "width": 1, "height": value["size"], "align": "centre",
        **({"text": "YOUR TEXT"} if source == "label" else {}),
        "colour": 0xdceccf, "nightColour": 0x8d99ae, "visible": "both"})
    return _fit_clock(edited, identity, record["font"])


def set_label_text(scene, element_id, text):
    """Fit literal text atomically; fixed clipping boxes retain their geometry."""
    from designer_model import validate_scene, scene_font_pack
    scene = validate_scene(scene)
    target = _clock_target(scene, element_id)
    if target["source"] != "label":
        raise ValueError("Select a custom text element.")
    if not isinstance(text, str) or len(text) > 80:
        raise ValueError("Custom text supports up to 80 characters.")
    font = scene_font_pack(scene)["fonts"][target["font"]]
    if any(str(ord(char)) not in font["glyphs"] for char in text):
        raise ValueError("This text contains characters unavailable in the selected font.")
    return _fit_clock(scene, element_id, font, text=text)
