"""The wireless encoder uses the signed export's canonical mapping and glyph inputs."""
import base64
import struct
import unittest
import zlib

from bridge import dispatch, mapping
from designer_export import scene_resources
from designer_model import DEVICES, validate_scene
from designer_typography import _raw
from designer_wireless import CHUNK_BYTES, MAX_CHUNKS, MAX_ELEMENTS, SCHEMA_ID, packed_coverage


def unpack_coverage(mask):
    output = bytearray()
    cursor = 0
    while cursor < len(mask):
        tag = mask[cursor]
        cursor += 1
        count = (tag & 127) + 1
        if tag >= 128:
            output.extend(bytes([mask[cursor]]) * count)
            cursor += 1
        else:
            output.extend(mask[cursor:cursor + count])
            cursor += count
    return bytes(output)


class DesignerWirelessTests(unittest.TestCase):
    def scene(self, device="epix2pro47mm"):
        return validate_scene({
            "version": 2, "name": "Wireless mapping", "device": device, "background": 0x1F3354,
            "elements": [{"id": "clock", "source": "time", "font": "time", "x": 60, "y": 120,
                          "width": 260, "align": "centre", "colour": 0xFFF1C2,
                          "nightColour": 0x505050, "visible": "both"}],
        })

    def send(self, scene, token):
        return dispatch({"operation": "wireless-payload", "payload": {"scene": scene, "mapping": token}})

    def test_requires_current_native_mapping(self):
        scene = self.scene()
        before = mapping(scene)
        scene["elements"][0]["y"] += 1
        with self.assertRaisesRegex(ValueError, "resources changed"):
            self.send(scene, before)
        with self.assertRaisesRegex(ValueError, "resources changed"):
            self.send(scene, "preview:" + mapping(scene))

    def test_wire_glyph_retains_canonical_eight_bit_coverage_and_metrics(self):
        scene = self.scene()
        result = self.send(scene, mapping(scene))
        chunks = [base64.b64decode(chunk, validate=True) for chunk in result["chunks"]]
        self.assertEqual(result["device"], scene["device"])
        self.assertLessEqual(len(chunks), MAX_CHUNKS)
        self.assertTrue(all(len(chunk) == CHUNK_BYTES for chunk in chunks[:-1]))
        wire = b"".join(chunks)
        marker, schema, size, _, fonts = struct.unpack_from(">3sIHIB", wire)
        self.assertEqual((marker, schema, size, fonts), (b"DS\x01", SCHEMA_ID, DEVICES[scene["device"]], 1))
        self.assertEqual(zlib.adler32(wire[:-4]), struct.unpack_from(">I", wire, len(wire) - 4)[0])
        _, glyph_count = struct.unpack_from(">BB", wire, 14)
        pack, _, _, _, _, codes, _, _ = scene_resources(scene)
        atlas_width, _, pixels = _raw(pack["images"]["time"])
        cursor = 16
        seen = set()
        for _ in range(glyph_count):
            code, width, height, offset_y, advance, offset_x, length = struct.unpack_from(">HHHhhhH", wire, cursor)
            cursor += 14
            seen.add(code)
            expected = pack["fonts"]["time"]["glyphs"][str(code)]
            self.assertEqual((width, height, offset_y, advance, offset_x), tuple(expected[key]
                             for key in ("width", "height", "yoffset", "xadvance", "xoffset")))
            x, y = expected["x"], expected["y"]
            expected_pixels = b"".join(pixels[row * atlas_width + x:row * atlas_width + x + width]
                                       for row in range(y, y + height))
            self.assertEqual(unpack_coverage(wire[cursor:cursor + length]), expected_pixels)
            cursor += length
        self.assertEqual(seen, codes["time"] & {int(code) for code in pack["fonts"]["time"]["glyphs"]})
        self.assertEqual(wire[cursor], 1)

    def test_coverage_packets_handle_partial_alpha_and_boundaries(self):
        coverage = bytes(range(256)) + b"\x19" * 131 + b"\xff" * 128 + b"\x00" * 2
        self.assertEqual(unpack_coverage(packed_coverage(coverage)), coverage)

    def test_over_budget_and_unsupported_designs_keep_usb_as_an_option(self):
        scene = self.scene()
        scene["elements"] = [dict(scene["elements"][0], id=f"clock{index}") for index in range(MAX_ELEMENTS + 1)]
        with self.assertRaisesRegex(ValueError, "wireless size or memory budget.*USB"):
            self.send(scene, mapping(scene))
        scene = self.scene(device="fr165m")
        with self.assertRaisesRegex(ValueError, "unavailable.*USB"):
            self.send(scene, mapping(scene))


if __name__ == "__main__":
    unittest.main()
