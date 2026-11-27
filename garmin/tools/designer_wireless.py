"""Build wire assets from the USB renderer's canonical resources and layer rows."""
import base64
from itertools import groupby
import json
from pathlib import Path
import re
import shutil
import struct
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET
import zlib

from designer_activity import ICON_VARIANTS
from designer_charts import device_colour
from designer_export import TYPE_SOURCES, VIEW_SOURCE, _mc, _provider_patch, scene_resources
from designer_metrics import text_cases
from designer_model import CATALOG, DEVICES
from designer_typography import _raw
from designer_weather import weather_icon_switch

GARMIN = Path(__file__).resolve().parent.parent
SUPPORTED = json.loads((GARMIN.parent / "shared/wireless-devices.json").read_text())
TRANSFER_LIMITS = json.loads((GARMIN.parent / "shared/wireless-limits.json").read_text())
CHUNK_BYTES = TRANSFER_LIMITS["chunkBytes"]
MAX_CHUNKS = TRANSFER_LIMITS["maxChunks"]
MAX_ATLAS = 512
MAX_FONTS = 24
MAX_GLYPHS = 120
MAX_ELEMENTS = 24
MAX_RECTANGLES = 384
SOURCES = [item["id"] for item in CATALOG]
WIDGETS = {"stepsWeek", "floorsWeek", "runWeek", "walkWeek", "weeklyWalk"}
# A catalogue change must never let an earlier receiver interpret a source
# ordinal as a different live reading or artwork type.
SCHEMA_ID = zlib.crc32(json.dumps([
    (item["id"], item["kind"], TYPE_SOURCES.get(item["id"], 0), item["id"] in WIDGETS)
    for item in CATALOG
], separators=(",", ":")).encode()) & 0x7fffffff
LIMIT_ERROR = ("This design exceeds the wireless size or memory budget. "
               "Try fewer elements, smaller fonts or a simpler fill, or use Garmin export over USB.")


def packed_coverage(pixels):
    """Encode full 8-bit coverage with repeat and literal packets."""
    output = bytearray()
    literal = bytearray()

    def flush():
        while literal:
            length = min(len(literal), 128)
            output.append(length - 1)
            output.extend(literal[:length])
            del literal[:length]

    for alpha, group in groupby(pixels):
        length = sum(1 for _ in group)
        while length >= 3:
            flush()
            count = min(length, 128)
            output.extend((127 + count, alpha))
            length -= count
        literal.extend(bytes([alpha]) * length)
    flush()
    return bytes(output)


def build_chunks(scene):
    device = scene["device"]
    if device not in SUPPORTED:
        raise ValueError("Wireless sync is unavailable for this watch. Use Garmin export over USB.")
    try:
        pack, _, _, _, fonts, codes, rings, rows = scene_resources(scene)
    except ValueError as error:
        if "budget" in str(error):
            raise ValueError(LIMIT_ERROR) from None
        raise
    if (len(rows) > MAX_ELEMENTS or len(fonts) > MAX_FONTS
            or sum(len(row[12]) // 2 for row in rows if row[10] == "fill") > MAX_RECTANGLES):
        raise ValueError(LIMIT_ERROR)
    glyph_count = sum(sum(int(code) in codes[key] for code in pack["fonts"][key]["glyphs"])
                      for key in fonts)
    if glyph_count > MAX_GLYPHS:
        raise ValueError(LIMIT_ERROR)
    body = bytearray(struct.pack(">3sIHIB", b"DS\x01", SCHEMA_ID, DEVICES[device],
                                 device_colour(scene["background"]), len(fonts)))
    atlas_x = atlas_y = atlas_row = 0
    for key in fonts:
        font = pack["fonts"][key]
        atlas_width, _, coverage = _raw(pack["images"][key])
        glyphs = sorted((int(code), glyph) for code, glyph in font["glyphs"].items()
                        if int(code) in codes[key])
        body.extend(struct.pack(">BB", int(font.get("inkBounds", False)), len(glyphs)))
        for code, glyph in glyphs:
            x, y, width, height = (glyph[field] for field in ("x", "y", "width", "height"))
            if width and height:
                if atlas_x + width > MAX_ATLAS:
                    atlas_y += atlas_row + 1
                    atlas_x = atlas_row = 0
                if width > MAX_ATLAS or atlas_y + height > MAX_ATLAS:
                    raise ValueError(LIMIT_ERROR)
                atlas_x += width + 1
                atlas_row = max(atlas_row, height)
            pixels = b"".join(coverage[row * atlas_width + x:row * atlas_width + x + width]
                              for row in range(y, y + height))
            mask = packed_coverage(pixels)
            if len(mask) > CHUNK_BYTES * MAX_CHUNKS:
                raise ValueError(LIMIT_ERROR)
            body.extend(struct.pack(">HHHhhhH", code, width, height, glyph["yoffset"],
                                    glyph["xadvance"], glyph["xoffset"], len(mask)))
            body.extend(mask)
    body.append(len(rows))
    for row in rows:
        literal = row[9].encode("utf-8")
        if len(literal) > 255:
            raise ValueError(LIMIT_ERROR)
        font = row[1] if row[10] != "ring" or any(rings[row[17]]) else 255
        body.extend(struct.pack(">BBHHHHBBBBBIIB", SOURCES.index(row[0]), row[1],
                                row[2], row[3], row[4], row[11], row[5], row[8], row[16],
                                row[18] | (row[19] << 1), row[27] + 1, row[6], row[7], len(literal)))
        body.extend(literal)
        if row[10] == "text":
            body.extend(struct.pack(">ii", row[25], row[26]))
        elif row[10] == "fill":
            body.extend(struct.pack(">H", len(row[12]) // 2))
            for span in row[12]:
                body.extend(struct.pack(">I", span))
        elif row[10] == "zones":
            body.extend(struct.pack(">10I", *row[23], *row[24]))
    body.extend(struct.pack(">I", zlib.adler32(body)))
    if len(body) > CHUNK_BYTES * MAX_CHUNKS:
        raise ValueError(LIMIT_ERROR)
    return [base64.b64encode(body[start:start + CHUNK_BYTES]).decode()
            for start in range(0, len(body), CHUNK_BYTES)]


def _wireless_renderer_source():
    """Use the USB layout and reading paths with a runtime atlas instead of Rez fonts."""
    source = "using Toybox.Application;\n" + VIEW_SOURCE
    start = source.index("        for (var i = 0; i < _fontResources")
    end = source.index("        _clockProvider =", start)
    source = source[:start] + """        _provider = new EpixCanvasComplicationProvider();
        _provider.designerConfigure([], []);
        restoreWireless();
""" + source[end:]
    source = source.replace("    private var _ringPositions as Dictionary<Number, Array<Array<Number>>> = @RING_TABLE@;\n", "")
    source = source.replace("    private var _nativeFonts as Array<WatchUi.FontResource> = [];\n", "")
    source = source.replace("    private var _fontResources as Array<ResourceId> = @FONT_RESOURCES@;",
                            "    private var _wireless as WirelessDesign or Null;\n"
                            "    private var _visible = false;\n"
                            "    private var _backgroundColour = 0;")
    source = source.replace("    function onShow() { _provider.start(); }",
                            "    function onShow() { _visible = true; _provider.start(); fetchStaged(); }")
    source = source.replace("    function onHide() { _provider.stop(); }",
                            "    function onHide() { _visible = false; _provider.stop(); }")
    source = source.replace("    function onUpdate(dc) {", "    private function drawWirelessFace(dc as Graphics.Dc) as Void {")
    source = source.replace("        var background = night ? 0 : @BACKGROUND@;",
                            "        var background = night ? 0 : _backgroundColour;")
    source = source.replace("        dc.clear();", """        dc.clear();
        if (_wireless == null) {
            var now = System.getClockTime();
            dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            dc.drawText(dc.getWidth() / 2, dc.getHeight() / 2, Graphics.FONT_LARGE,
                        now.hour.format("%02d") + ":" + now.min.format("%02d"),
                        Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
            return;
        }""")
    source = source.replace("        var nativeFont = _nativeFonts[element[1]];\n", "")
    source = source.replace("""            dc.drawText(operation[0], operation[1], nativeFont,
                        operation[2].toChar().toString(), Graphics.TEXT_JUSTIFY_LEFT);""",
                            """            _wireless.drawGlyph(dc, element[1], operation[2], operation[0], operation[1],
                                night ? element[7] : element[6]);""")
    source = source.replace("""            dc.drawText(element[2], element[3], _nativeFonts[element[1]],
                        (57856 + index).toChar().toString(), Graphics.TEXT_JUSTIFY_LEFT);""",
                            """            _wireless.drawGlyph(dc, element[1], 57856 + index, element[2], element[3], colour);""")
    source = source.replace("        var ticks = ringTicks(element[17]);", "        if (element[1] == 255) { return; }\n        var ticks = _fonts[element[1]] as Dictionary;")
    source = source.replace("i < ticks.size()", "i < 60")
    source = source.replace("""            var position = ticks[i];
            if (position.size() == 0) { continue; }
            dc.setColor(shade(colour, brightness), Graphics.COLOR_TRANSPARENT);
            dc.drawText(element[2] + position[0], element[3] + position[1],
                _nativeFonts[element[1]], position[2].toChar().toString(), Graphics.TEXT_JUSTIFY_LEFT);""",
                            """            var position = ticks[57600 + i] as Array<Number> or Null;
            if (position == null) { continue; }
            _wireless.drawGlyph(dc, element[1], 57600 + i, element[2] + position[6],
                                element[3] + position[4], shade(colour, brightness));""")
    source = source[:source.index("    private function ringTicks(")]
    source += (GARMIN / "wireless/DesignerViewMethods.mc").read_text() + "}\n"
    replacements = {
        "@ELEMENTS@": "[]", "@FONTS@": "", "@FORCED_NIGHT@": "null", "@PROOF@": "false",
        "@SAMPLES@": "{}", "@RING_TABLE@": "{}", "@METRIC_TEXT_CASES@": text_cases(),
        "@WEATHER_ICON_SWITCH@": weather_icon_switch(ICON_VARIANTS["temperatureIcon"]),
    }
    return re.sub(r"@[A-Z_]+@", lambda match: replacements[match[0]], source)


def prepare_watch(project, device, relay, watch_token):
    if not isinstance(device, str) or device not in SUPPORTED:
        raise ValueError("Choose a watch that supports Deets wireless sync.")
    if not isinstance(relay, str) or len(relay) > 255 or not re.fullmatch(r"https://[\w.\-\[\]:]+", relay, re.ASCII):
        raise ValueError("Enter the phone-reachable HTTPS relay origin.")
    host = urlsplit(relay).hostname
    if not host or host in {"localhost", "127.0.0.1", "::1", "0.0.0.0", "::"}:
        raise ValueError("Enter the phone-reachable HTTPS relay origin.")
    if not isinstance(watch_token, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", watch_token):
        raise ValueError("The relay pairing credential is invalid.")
    shutil.copy2(GARMIN / "monkey.jungle", project)
    (project / "source").mkdir()
    for name in ("EpixCanvasData.mc", "EpixCanvasComplications.mc"):
        shutil.copy2(GARMIN / "source" / name, project / "source")
    for name in ("WirelessApp.mc", "WirelessDesign.mc"):
        shutil.copy2(GARMIN / "wireless" / name, project / "source")
    _provider_patch(project, [], [], dynamic=True)
    (project / "source/DesignerView.mc").write_text(_wireless_renderer_source())
    (project / "source/WirelessConfig.mc").write_text(f"""(:background)
module WirelessConfig {{
    const URL = {_mc(relay + "/v1/watch")};
    const TOKEN = {_mc(watch_token)};
    const MAX_CHUNKS = {MAX_CHUNKS};
    const CHUNK_LENGTH = {CHUNK_BYTES * 4 // 3};
    const CHUNK_BYTES = {CHUNK_BYTES};
}}
module WirelessSchema {{
    const ID = {SCHEMA_ID};
    const SIZE = {DEVICES[device]};
    const ATLAS = {MAX_ATLAS};
    const MAX_GLYPHS = {MAX_GLYPHS};
    const MAX_FONTS = {MAX_FONTS};
    const MAX_ELEMENTS = {MAX_ELEMENTS};
    const MAX_RECTANGLES = {MAX_RECTANGLES};
    const SOURCES = {_mc(SOURCES)};
    const KINDS = {_mc([item["kind"] for item in CATALOG])};
    const TYPES = {_mc([TYPE_SOURCES.get(source, 0) for source in SOURCES])};
    const WIDGETS = {_mc([source in WIDGETS for source in SOURCES])};
}}
""")
    namespace = "{http://www.garmin.com/xml/connectiq}"
    ET.register_namespace("iq", "http://www.garmin.com/xml/connectiq")
    manifest = ET.parse(GARMIN / "manifest.xml")
    app = manifest.find(namespace + "application")
    app.set("id", "116cb992002245dcb9d9bfcf588d806e")
    app.set("entry", "WirelessApp")
    products = app.find(namespace + "products")
    products.clear()
    ET.SubElement(products, namespace + "product", {"id": device})
    permissions = app.find(namespace + "permissions")
    for permission in ("Background", "Communications"):
        ET.SubElement(permissions, namespace + "uses-permission", {"id": permission})
    manifest.write(project / "manifest.xml", encoding="utf-8", xml_declaration=True)

    resources = project / "resources"
    (resources / "drawables").mkdir(parents=True)
    shutil.copy2(GARMIN / "resources/drawables/launcher_icon.png", resources / "drawables")
    (resources / "drawables/drawables.xml").write_text(
        '<drawables><bitmap id="LauncherIcon" filename="launcher_icon.png" /></drawables>')
    (resources / "strings.xml").write_text('<strings><string id="AppName">Deets Wireless</string></strings>')
