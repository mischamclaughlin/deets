"""Exercise opt-in settings generation with the existing native export resources."""

from copy import deepcopy
from pathlib import Path
import shutil
import tempfile
import unittest

from designer_activity import add_activity
from designer_export import prepare_scene_project
from designer_model import ROOT, font_pack, validate_scene


class WatchSettingsExportTests(unittest.TestCase):
    def scene(self):
        scene = add_activity({
            "version": 2, "device": "epix2pro47mm", "name": "Settings fixture",
            "background": 0x102039, "elements": [],
        }, "steps", {"icon": True, "graph": True})
        height = font_pack(scene["device"])["fonts"]["widget"]["height"]
        scene["elements"].extend({
            "id": identity, "source": source, "font": "widget", "x": 125, "y": 130,
            "width": 165, "height": height, "align": "centre", "boxSizing": "fixed",
            "colour": 0xFFFFFF, "nightColour": 0xC0C0C0, "visible": "both",
        } for identity, source in (("clock", "timeSeconds"), ("seconds", "seconds")))
        return validate_scene(scene)

    def generated(self, scene, proof=False):
        with tempfile.TemporaryDirectory() as temporary:
            project = Path(temporary)
            shutil.copy2(ROOT / "manifest.xml", project / "manifest.xml")
            shutil.copytree(ROOT / "source", project / "source")
            shutil.copytree(ROOT / "resources", project / "resources")
            prepare_scene_project(project, scene, proof=proof)
            return {path.name: path.read_text() for path in (project / "source").glob("*.mc")}

    def test_opt_in_adds_independent_settings_and_reuses_the_original_rows(self):
        scene = self.scene()
        colour = {"name": "Amber", "colour": 0xE5A327, "nightColour": 0x914E03}
        scene["watchBackgrounds"] = [colour]
        scene["elements"][0]["watchOptions"] = {"data": ["temperature", "heartRate"], "colours": [colour]}
        scene["elements"][3]["watchOptions"] = {"seconds": True}
        scene["elements"][4]["watchOptions"] = {"seconds": True}
        generated = self.generated(scene)
        settings = generated["DesignerWatchSettings.mc"]
        self.assertIn('["Colour scheme", ["Original", "Amber"]]', settings)
        self.assertIn('["Daily steps data", ["Daily steps", "Temperature", "Heart rate"]]', settings)
        self.assertIn('["Time with seconds", ["Original", "Hide seconds"]]', settings)
        self.assertIn('["Seconds", ["Original", "Hide seconds"]]', settings)
        self.assertIn("Storage.setValue(_setting, item.getId() as Number)", settings)
        self.assertIn("function getSettingsView()", generated["EpixCanvasApp.mc"])

        view = generated["DesignerView.mc"]
        self.assertIn('_elements[0][0] = ["steps", "temperature", "heartRate"][selection]', view)
        self.assertIn('_elements[1][0] = ["stepsIcon", "temperatureIcon", "heartIcon"][selection]', view)
        self.assertRegex(view, r'_elements\[1\]\[1\] = \[\d+, \d+, \d+\]\[selection\]')
        self.assertNotIn("_elements[2][0] =", view)  # The linked graph stays independent.
        self.assertIn('_elements[3][0] = ["timeSeconds", "time"][selection]', view)
        self.assertIn('_elements[4][8] = [0, 3][selection]', view)
        self.assertIn("if (element[8] == 3 ||", view)
        self.assertIn("var background = night ? _watchNightBackground : _watchDayBackground", view)
        self.assertIn("_slotTypes = [2, 18, 38];", generated["EpixCanvasComplications.mc"])
        self.assertIn("_widgetTypes = [2];", generated["EpixCanvasComplications.mc"])

    def test_colour_scheme_applies_all_matching_pairs_and_restores_unassigned_colours(self):
        from designer_charts import device_colour
        scene = self.scene()
        amber = {"name": "Amber", "colour": 0xE5A327, "nightColour": 0x914E03}
        blue = {"name": "Blue", "colour": 0xA2D3FC, "nightColour": 0x0A37E7}
        scene["watchBackgrounds"] = [amber]
        layer, icon = scene["elements"][:2]
        layer["watchOptions"] = {"colours": [blue, {**amber, "name": "amber"}]}
        icon["watchOptions"] = {"colours": [blue]}
        generated = self.generated(scene)
        settings = generated["DesignerWatchSettings.mc"]
        self.assertIn('["Colour scheme", ["Original", "Amber", "Blue"]]', settings)
        self.assertEqual(settings.count('"Colour scheme"'), 1)
        self.assertNotIn('"Daily steps colour"', settings)
        self.assertNotIn('["Background",', settings)
        view = generated["DesignerView.mc"]
        self.assertIn("_watchDayBackground = [1056825, 15049511, 1056825][selection]", view)
        self.assertIn("_watchNightBackground = [0, 9522691, 0][selection]", view)
        self.assertIn(f"_elements[0][6] = {[device_colour(colour) for colour in (layer['colour'], amber['colour'], blue['colour'])]}[selection]", view)
        self.assertIn(f"_elements[1][7] = {[icon['nightColour'], icon['nightColour'], blue['nightColour']]}[selection]", view)

    def test_alternate_value_keeps_the_designed_box_and_original_restores_hug(self):
        scene = self.scene()
        scene["elements"][0]["boxSizing"] = "hug"
        scene["elements"][0]["watchOptions"] = {"data": ["weeklyWalk"]}
        generated = self.generated(scene)
        self.assertIn("_elements[0][19] = [true, false][selection]", generated["DesignerView.mc"])
        self.assertIn("_widgetTypes = [-5, 2];", generated["EpixCanvasComplications.mc"])

    def test_proof_and_empty_settings_keep_the_original_native_renderer(self):
        base = self.scene()
        scene = deepcopy(base)
        scene["watchBackgrounds"] = []
        scene["elements"][0]["watchOptions"] = {"data": [], "colours": []}
        self.assertEqual(self.generated(scene), self.generated(base))

        scene["elements"][0]["watchOptions"] = {"data": ["heartRate"]}
        scene["elements"][3]["watchOptions"] = {"seconds": True}
        self.assertEqual(self.generated(scene, proof=True), self.generated(base, proof=True))
