"""Editable typography remains a shared, exact native-pixel asset."""
import copy
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

import bridge
import designer_model as model
import designer_typography as typography
import designer_export as exporter

SETTINGS = {"family": "time", "size": 70, "thickness": 0, "width": 100, "letterSpacing": 1}


class TypographyTests(unittest.TestCase):
    def scene(self):
        return {"version": 2, "name": "Typography", "device": "epix2pro47mm", "background": 0, "edgeInset": 16,
            "elements": [{"id": "clock", "source": "time", "font": "time", "x": 88, "y": 164,
                "width": 240, "height": 88, "align": "centre", "colour": 0xdceccf, "nightColour": 0x8d99ae, "visible": "both"}]}

    def test_settings_are_bounded_and_cannot_reference_paths(self):
        for change in ({"family": "/tmp/font.ttf"}, {"family": "upload:../../outside"}, {"size": True},
                       {"size": 161}, {"thickness": 7}, {"width": 201}, {"letterSpacing": -5}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                typography.settings({**SETTINGS, **change})
        with self.assertRaises(ValueError):
            typography.load("generated:../../outside", "epix2pro47mm")

    def test_typography_keeps_centre_and_native_bounds_without_mutating_scene(self):
        original = self.scene()
        before = copy.deepcopy(original)
        changed = typography.apply(original, "clock", SETTINGS)
        self.assertEqual(original, before)
        self.assertEqual(changed, model.validate_scene(changed))
        clock = changed["elements"][0]
        self.assertLessEqual(abs(clock["x"] + clock["width"]/2 - 208), 0.5)
        self.assertEqual(clock["y"] + clock["height"]/2, 208)
        self.assertEqual(clock["height"], 70)
        layout = bridge.layout({"scene": changed})
        self.assertEqual(len(layout["ops"]), 5)
        self.assertIn(clock["font"], layout["assets"])
        self.assertEqual(clock["typography"], SETTINGS)
        self.assertNotEqual(bridge.mapping(original), layout["mapping"])

    def test_width_thickness_tracking_and_font_selection_change_exact_assets(self):
        key, record = typography.generate("epix2pro47mm", SETTINGS)
        for change in ({"width": 125}, {"thickness": 1}, {"letterSpacing": 5}, {"family": "widget"}, {"size": 100}):
            with self.subTest(change=change):
                changed_key, changed = typography.generate("epix2pro47mm", {**SETTINGS, **change})
                self.assertNotEqual(key, changed_key)
                if "letterSpacing" not in change:
                    self.assertNotEqual(record["image"], changed["image"])
                if "width" in change:
                    self.assertGreater(changed["font"]["glyphs"]["48"]["width"], record["font"]["glyphs"]["48"]["width"])
                glyph = changed["font"]["glyphs"]["48"]
                self.assertEqual(glyph["xadvance"], glyph["width"] + change.get("letterSpacing", 1))
        self.assertEqual(typography.generate("epix2pro47mm", SETTINGS)[0], key)

    def test_selection_typography_changes_only_the_requested_properties(self):
        scene = typography.apply(self.scene(), "clock", SETTINGS)
        scene["elements"].append({**scene["elements"][0], "id": "second"})
        second = {**SETTINGS, "size": 58, "width": 85}
        scene = typography.apply(scene, "second", second)
        before = copy.deepcopy(scene)
        mapping = bridge.dispatch({"operation": "typography", "payload": {
            "scene": scene, "elementIds": ["clock", "second"], "typography": {"letterSpacing": 4}}})
        self.assertEqual([element["typography"] for element in mapping["scene"]["elements"]],
                         [{**SETTINGS, "letterSpacing": 4}, {**second, "letterSpacing": 4}])
        with self.assertRaises(ValueError):
            typography.apply_selection(scene, ["clock", "missing"], {"letterSpacing": 4})
        self.assertEqual(scene, before)

    def test_negative_tracking_keeps_every_valid_time_unclipped(self):
        scene = typography.apply(self.scene(), "clock", {**SETTINGS, "letterSpacing": -4})
        clock = scene["elements"][0]
        font = model.scene_font_pack(scene)["fonts"][clock["font"]]
        for hour in range(24):
            for minute in range(60):
                text = f"{hour:02d}:{minute:02d}"
                operations = model.layout_text(text, clock, font)
                self.assertEqual([operation["width"] for operation in operations],
                    [font["glyphs"][str(ord(char))]["width"] for char in text])

    def test_rejects_non_fitting_typography_and_mismatched_metadata(self):
        with self.assertRaisesRegex(ValueError, "does not fit"):
            typography.apply(self.scene(), "clock", {**SETTINGS, "size": 160, "width": 200})
        changed = typography.apply(self.scene(), "clock", SETTINGS)
        changed["elements"][0]["typography"]["size"] = 72
        with self.assertRaisesRegex(ValueError, "do not match"):
            model.validate_scene(changed)

    def test_generated_asset_content_is_verified_and_device_specific(self):
        key, _ = typography.generate("epix2pro47mm", SETTINGS)
        with self.assertRaisesRegex(ValueError, "selected watch"):
            typography.load(key, "epix2pro42mm")
        with tempfile.TemporaryDirectory() as directory, patch.object(typography, "CACHE", Path(directory)):
            path = Path(directory) / (key.split(":")[1] + ".json")
            path.write_text("{}")
            with self.assertRaisesRegex(ValueError, "changed"):
                typography.load(key, "epix2pro47mm")

    def test_generated_fonts_are_used_in_temporary_export(self):
        scene = typography.apply(self.scene(), "clock", SETTINGS)
        with tempfile.TemporaryDirectory() as directory:
            project = Path(directory)
            shutil.copytree(model.ROOT / "source", project / "source")
            shutil.copytree(model.ROOT / "resources", project / "resources")
            shutil.copy2(model.ROOT / "manifest.xml", project / "manifest.xml")
            exporter.prepare_scene_project(project, scene)
            paths = list((project / "resources/designer-fonts").glob("font-*.fnt"))
            self.assertTrue(paths)
            self.assertEqual(paths[0].name, "font-0.fnt")
            source = (project / "source/DesignerView.mc").read_text()
            self.assertIn("advance + glyph[6] + glyph[2]", source)

    def test_uploaded_font_generates_bounded_local_assets(self):
        path = Path("/System/Library/Fonts/Supplemental/Arial.ttf")
        if not path.is_file():
            self.skipTest("No system TTF fixture is available.")
        data = path.read_bytes()
        identity = hashlib.sha256(data).hexdigest()
        with tempfile.TemporaryDirectory() as directory, patch.object(typography, "CACHE", Path(directory)):
            (Path(directory) / f"{identity}.font").write_bytes(data)
            settings = {**SETTINGS, "family": f"upload:{identity}", "size": 50}
            key, record = typography.generate("epix2pro47mm", settings)
            self.assertEqual(record["font"]["height"], 50)
            self.assertEqual(set(record["font"]["glyphs"]), {str(ord(c)) for c in typography.CODES})
            self.assertEqual(typography.load(key, "epix2pro47mm")["font"], record["font"])
            (Path(directory) / f"{identity}.font").write_bytes(b"OTTOinvalid")
            with self.assertRaisesRegex(ValueError, "invalid or has changed"):
                typography.generate("epix2pro47mm", settings)

    def test_refresh_restores_uploaded_font_after_reupload_into_empty_cache(self):
        data = typography.INCLUDED_FONTS["time"].read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        with tempfile.TemporaryDirectory() as directory, patch.object(typography, "CACHE", Path(directory)):
            (Path(directory) / f"{digest}.font").write_bytes(data)
            scene = typography.set_watch_font(self.scene(), f"upload:{digest}")
            backup = json.dumps(scene)

        request = {"operation": "refresh-fonts", "payload": {"scene": json.loads(backup)}}
        with tempfile.TemporaryDirectory() as directory, patch.object(typography, "CACHE", Path(directory)):
            cache = Path(directory)
            with self.assertRaisesRegex(ValueError, "Re-upload the original font"):
                bridge.dispatch(request)

            uploaded = cache / f"{digest}.font"
            uploaded.write_bytes(typography.INCLUDED_FONTS["widget"].read_bytes())
            with self.assertRaisesRegex(ValueError, "invalid or has changed"):
                bridge.dispatch(request)

            uploaded.write_bytes(data)
            self.assertEqual(list(cache.iterdir()), [uploaded])
            restored = bridge.dispatch(request)

            self.assertEqual(restored["scene"], scene)
            font = scene["elements"][0]["font"]
            self.assertIn(font, restored["assets"])
            self.assertEqual(typography.load(font, scene["device"])["sourceHash"], digest)

    def test_refresh_repairs_corrupt_uploaded_atlas_only_with_matching_font(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            cache = root / "cache"
            cache.mkdir()
            original = root / "original" / "Clock.ttf"
            substitute = root / "substitute" / original.name
            for file, family in ((original, "time"), (substitute, "widget")):
                file.parent.mkdir()
                shutil.copyfile(typography.INCLUDED_FONTS[family], file)

            def upload(file):
                # Mirror the upload route: filenames are metadata and bytes determine identity.
                digest = hashlib.sha256(file.read_bytes()).hexdigest()
                shutil.copyfile(file, cache / f"{digest}.font")
                return digest

            with patch.object(typography, "CACHE", cache):
                digest = upload(original)
                scene = typography.set_watch_font(self.scene(), f"upload:{digest}")
                key = scene["elements"][0]["font"]
                atlas = cache / f"{key.split(':')[1]}.json"
                complete = atlas.read_bytes()
                expected_asset = bridge.layout({"scene": scene})["assets"][key]
                atlas.write_bytes(b"{}")
                request = {"operation": "refresh-fonts", "payload": {"scene": json.loads(json.dumps(scene))}}

                (cache / f"{digest}.font").unlink()
                self.assertNotEqual(upload(substitute), digest)
                with self.assertRaisesRegex(ValueError, "Re-upload the original font"):
                    bridge.dispatch(request)
                self.assertEqual(request["payload"]["scene"], scene)
                self.assertEqual(atlas.read_bytes(), b"{}")

                self.assertEqual(upload(original), digest)
                restored = bridge.dispatch(request)
                self.assertEqual(restored["scene"], scene)
                self.assertEqual(restored["assets"][key], expected_asset)
                self.assertEqual(atlas.read_bytes(), complete)

    def test_refresh_rejects_regenerated_atlas_with_different_id_before_writing(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(typography, "CACHE", Path(directory)):
            scene = typography.set_watch_font(self.scene(), "time")
            key = scene["elements"][0]["font"]
            atlas = Path(directory) / f"{key.split(':')[1]}.json"
            atlas.write_bytes(b"{}")
            before = {file.name: file.read_bytes() for file in Path(directory).iterdir()}

            with patch.object(typography, "RASTER_VERSION", "test-other-rasteriser"):
                with self.assertRaisesRegex(ValueError, "does not match the saved design"):
                    typography.refresh_fonts(scene)

            self.assertEqual({file.name: file.read_bytes() for file in Path(directory).iterdir()}, before)
