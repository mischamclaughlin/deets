using Toybox.Graphics;
using Toybox.StringUtil;
using Toybox.System;
import Toybox.Lang;

class WirelessFormatError extends Lang.Exception {
    function initialize() { Exception.initialize(); }
}

// Read only the versioned, native-pixel format. No data from the relay is
// interpreted as code or as a resource name.
class WirelessReader {
    var offset = 0;
    var bytes as ByteArray;
    var limit as Number;

    function initialize(chunks as Array) {
        require(chunks.size() >= 1 && chunks.size() <= WirelessConfig.MAX_CHUNKS);
        bytes = []b;
        for (var i = 0; i < chunks.size(); i += 1) {
            var chunk = chunks[i];
            require(chunk instanceof String && chunk.length() >= 4 &&
                    chunk.length() <= WirelessConfig.CHUNK_LENGTH && (chunk.length() % 4) == 0 &&
                    (i + 1 == chunks.size() || chunk.length() == WirelessConfig.CHUNK_LENGTH));
            require(System.getSystemStats().freeMemory > 8192);
            var part = StringUtil.convertEncodedString(chunk, {
                    :fromRepresentation => StringUtil.REPRESENTATION_STRING_BASE64,
                    :toRepresentation => StringUtil.REPRESENTATION_BYTE_ARRAY }) as ByteArray;
            require(part.size() > 0 && (i + 1 == chunks.size() || part.size() == WirelessConfig.CHUNK_BYTES));
            bytes.addAll(part);
        }
        limit = bytes.size() - 4;
        require(limit >= 15);
        var a = 1;
        var b = 0;
        for (var position = 0; position < limit; position += 1) {
            a = (a + bytes[position]) % 65521;
            b = (b + a) % 65521;
        }
        require(bytes[limit] * 256 + bytes[limit + 1] == b &&
                bytes[limit + 2] * 256 + bytes[limit + 3] == a);
    }

    function require(condition as Boolean) as Void {
        if (!condition) { throw new WirelessFormatError(); }
    }

    function byte() as Number {
        require(offset < limit);
        var value = bytes[offset];
        offset++;
        return value;
    }

    function word() as Number { return (byte() << 8) | byte(); }

    function signedWord() as Number {
        var value = word();
        return value < 32768 ? value : value - 65536;
    }

    function number() as Number { return (word() << 16) | word(); }

    function colour(transparent as Boolean) as Number {
        var value = number();
        require((value >= 0 && value <= 0xffffff) || (transparent && value == -1));
        return value;
    }

    function literal(length as Number) as String {
        if (length == 0) { return ""; }
        require(offset + length <= limit);
        var encoded = bytes.slice(offset, offset + length);
        offset += length;
        var decoded = StringUtil.convertEncodedString(encoded, {
            :fromRepresentation => StringUtil.REPRESENTATION_BYTE_ARRAY,
            :toRepresentation => StringUtil.REPRESENTATION_STRING_PLAIN_TEXT,
            :encoding => StringUtil.CHAR_ENCODING_UTF8 }) as String;
        require(decoded.toCharArray().size() <= 80);
        return decoded;
    }

    // Each packet carries up to 128 literal samples or up to 128 repeated
    // samples. Keep the 8-bit atlas coverage, including partial alpha.
    function mask(length as Number, x as Number, y as Number, width as Number, height as Number,
                  dc as Graphics.Dc or Null) as Void {
        var end = offset + length;
        require(end <= limit);
        var remaining = width * height;
        var column = 0;
        var row = 0;
        while (offset < end) {
            var tag = byte();
            var repeat = tag >= 128;
            var count = (tag & 127) + 1;
            require(offset + (repeat ? 1 : count) <= end && count <= remaining);
            remaining -= count;
            if (repeat) {
                var alpha = byte();
                while (count > 0) {
                    var run = count < width - column ? count : width - column;
                    if (alpha != 0 && dc != null) {
                        dc.setFill((alpha << 24) | 0xffffff);
                        dc.fillRectangle(x + column, y + row, run, 1);
                    }
                    column += run;
                    count -= run;
                    if (column == width) { column = 0; row++; }
                }
            } else {
                for (var i = 0; i < count; i++) {
                    var alpha = byte();
                    if (alpha != 0 && dc != null) {
                        dc.setFill((alpha << 24) | 0xffffff);
                        dc.fillRectangle(x + column, y + row, 1, 1);
                    }
                    column++;
                    if (column == width) { column = 0; row++; }
                }
            }
        }
        require(remaining == 0);
    }
}

class WirelessDesign {
    var elements as Array<Array> = [];
    var fonts as Array<Dictionary> = [];
    var inkBounds as Array<Boolean> = [];
    var types as Array<Number> = [];
    var widgetTypes as Array<Number> = [];
    var background as Number;
    private var _atlas as Graphics.BufferedBitmapReference or Null;
    private var _width = 0;
    private var _height = 0;

    function initialize(chunks as Array) {
        var input = new WirelessReader(chunks);
        input.require(input.byte() == 68 && input.byte() == 83 && input.byte() == 1);
        input.require(input.number() == WirelessSchema.ID && input.word() == WirelessSchema.SIZE);
        background = input.colour(false);
        var fontsOffset = input.offset;
        readFonts(input, null);
        readElements(input);
        input.require(input.offset == input.limit);
        if (_width > 0 && _height > 0) {
            _atlas = Graphics.createBufferedBitmap({
                :width => _width, :height => _height, :alphaBlending => Graphics.ALPHA_BLENDING_FULL
            });
            var bitmap = _atlas.get();
            input.require(bitmap != null);
            var dc = bitmap.getDc();
            dc.setColor(Graphics.COLOR_TRANSPARENT, Graphics.COLOR_TRANSPARENT);
            dc.clear();
            // Populate the alpha plane of an empty atlas with source coverage.
            input.offset = fontsOffset;
            readFonts(input, dc);
        }
    }

    private function readFonts(input as WirelessReader, dc as Graphics.Dc or Null) as Void {
        var count = input.byte();
        input.require(count <= WirelessSchema.MAX_FONTS);
        var glyphCount = 0;
        var x = 0;
        var y = 0;
        var rowHeight = 0;
        for (var index = 0; index < count; index++) {
            if (dc == null) { input.require(System.getSystemStats().freeMemory > 16384); }
            var ink = input.byte();
            var size = input.byte();
            glyphCount += size;
            input.require(ink <= 1 && size > 0 && glyphCount <= WirelessSchema.MAX_GLYPHS);
            var glyphs = {} as Dictionary;
            var previousCode = -1;
            for (var i = 0; i < size; i++) {
                if (dc == null && (i & 15) == 0) { input.require(System.getSystemStats().freeMemory > 12288); }
                var code = input.word();
                var width = input.word();
                var height = input.word();
                var vertical = input.signedWord();
                var advance = input.signedWord();
                var horizontal = input.signedWord();
                var maskSize = input.word();
                input.require(code > previousCode && width <= WirelessSchema.ATLAS && height <= WirelessSchema.ATLAS &&
                    vertical >= -512 && vertical <= 512 && horizontal >= -512 && horizontal <= 512 &&
                    advance >= 0 && advance <= 1024);
                previousCode = code;
                if (width > 0 && height > 0 && x + width > WirelessSchema.ATLAS) {
                    y += rowHeight + 1;
                    x = 0;
                    rowHeight = 0;
                }
                input.require(y + height <= WirelessSchema.ATLAS);
                if (dc == null) { glyphs[code] = [x, y, width, height, vertical, advance, horizontal]; }
                input.mask(maskSize, x, y, width, height, dc);
                if (width > 0 && height > 0) {
                    if (x + width > _width) { _width = x + width; }
                    if (y + height > _height) { _height = y + height; }
                    x += width + 1;
                    if (height > rowHeight) { rowHeight = height; }
                }
            }
            if (dc == null) {
                fonts.add(glyphs);
                inkBounds.add(ink == 1);
            }
        }
    }

    private function readElements(input as WirelessReader) as Void {
        var count = input.byte();
        input.require(count <= WirelessSchema.MAX_ELEMENTS);
        var rectangles = 0;
        for (var i = 0; i < count; i++) {
            input.require(System.getSystemStats().freeMemory > 12288);
            var sourceIndex = input.byte();
            input.require(sourceIndex < WirelessSchema.SOURCES.size());
            var source = WirelessSchema.SOURCES[sourceIndex];
            var kind = WirelessSchema.KINDS[sourceIndex];
            var font = input.byte();
            var x = input.word();
            var y = input.word();
            var width = input.word();
            var height = input.word();
            var align = input.byte();
            var visibility = input.byte();
            var divider = input.byte();
            var flags = input.byte();
            var vertical = input.byte() - 1;
            var day = input.colour(false);
            var night = input.colour(false);
            var text = input.literal(input.byte());
            input.require(width > 0 && height > 0 && x + width <= WirelessSchema.SIZE &&
                          y + height <= WirelessSchema.SIZE && align <= 2 && visibility <= 2 &&
                          divider <= 2 && flags <= 3 && vertical <= 2);
            var dayBackground = -1;
            var nightBackground = -1;
            var spans = [] as Array<Number>;
            var dayZones = [] as Array<Number>;
            var nightZones = [] as Array<Number>;
            if (kind.equals("text")) {
                input.require(font < fonts.size());
                dayBackground = input.colour(true);
                nightBackground = input.colour(true);
            } else if (kind.equals("fill")) {
                var size = input.word();
                rectangles += size;
                input.require(rectangles <= WirelessSchema.MAX_RECTANGLES);
                for (var rectangle = 0; rectangle < size; rectangle++) {
                    var origin = input.number();
                    var dimensions = input.number();
                    var spanWidth = dimensions >> 9;
                    var spanHeight = dimensions & 511;
                    input.require(origin >= 0 && spanWidth > 0 && spanHeight > 0 &&
                        (origin >> 9) + spanWidth <= width && (origin & 511) + spanHeight <= height);
                    spans.add(origin);
                    spans.add(dimensions);
                }
            } else if (kind.equals("zones")) {
                input.require(width >= 17);
                for (var zone = 0; zone < 5; zone++) { dayZones.add(input.colour(false)); }
                for (var zone = 0; zone < 5; zone++) { nightZones.add(input.colour(false)); }
            } else if (kind.equals("icon")) {
                input.require(font < fonts.size() && (fonts[font] as Dictionary).hasKey(57856));
            } else if (kind.equals("ring")) {
                input.require((font < fonts.size() || font == 255) && width == height && width >= 4);
            } else if (kind.equals("bars")) {
                input.require(width >= 25);
            } else if (kind.equals("solar")) {
                input.require(height >= 3);
            }
            elements.add([source, font, x, y, width, align, day, night, visibility,
                          text, kind, height, spans, [], -1, -1, divider, -1, (flags & 1) != 0,
                          (flags & 2) != 0, 0, 0, [], dayZones, nightZones,
                          dayBackground, nightBackground, vertical]);
            var type = WirelessSchema.TYPES[sourceIndex];
            if (type != 0 && types.indexOf(type) < 0) { types.add(type); }
            if (WirelessSchema.WIDGETS[sourceIndex] && widgetTypes.indexOf(type) < 0) { widgetTypes.add(type); }
        }
    }

    function drawGlyph(dc as Graphics.Dc, font as Number, code as Number, x as Number, y as Number,
                       colour as Number) as Void {
        var glyph = (fonts[font] as Dictionary)[code] as Array<Number> or Null;
        if (glyph == null || glyph[2] == 0 || glyph[3] == 0 || _atlas == null) { return; }
        var bitmap = _atlas.get();
        if (bitmap == null) { throw new WirelessFormatError(); }
        dc.drawBitmap2(x, y, bitmap, { :bitmapX => glyph[0], :bitmapY => glyph[1],
            :bitmapWidth => glyph[2], :bitmapHeight => glyph[3], :tintColor => 0xff000000 | colour });
    }
}
