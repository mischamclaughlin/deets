"""Exercise opt-in settings generation with the existing native export resources."""

from copy import deepcopy
from pathlib import Path
import shutil
import tempfile
import unittest

from designer_actions import set_colour_presets, set_elements_colour_preset
from designer_activity import add_activity
from designer_charts import device_colour
from designer_export import prepare_scene_project
from designer_model import ROOT, font_pack, validate_scene
from designer_device import convert_device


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
        scene["elements"][0]["watchOptions"] = {"data": ["temperature", "heartRate"]}
        scene = set_colour_presets(scene, [{"id": "ink", "name": "Ink", "colour": 0xFFFFFF,
                                            "watchColours": [colour]}])
        scene = set_elements_colour_preset(scene, [scene["elements"][0]["id"]], "both", "ink")
        scene["elements"][3]["watchOptions"] = {"seconds": True}
        scene["elements"][4]["watchOptions"] = {"seconds": True}
        generated = self.generated(scene)
        settings = generated["DesignerWatchSettings.mc"]
        self.assertIn('["Background", ["Original", "Amber"]]', settings)
        self.assertIn('["Ink style", ["Original", "Amber"]]', settings)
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

    def test_colour_styles_have_independent_choices_and_change_linked_channels_only(self):
        scene = add_activity(self.scene(), "heartRate", {"value": False, "icon": False, "graph": True})
        amber = {"name": "Amber", "colour": 0xE5A327, "nightColour": 0x914E03}
        blue = {"name": "Blue", "colour": 0xA2D3FC, "nightColour": 0x0A37E7}
        scene = set_colour_presets(scene, [
            {"id": "ink", "name": "Ink", "colour": 0xAAAAAA, "nightColour": 0xBBBBBB, "watchColours": [amber]},
            {"id": "accent", "name": "Accent", "colour": 0xCCCCCC, "nightColour": 0xDDDDDD, "watchColours": [blue]},
            {"id": "unused", "name": "Unused", "colour": 0, "watchColours": [blue]},
        ])
        layer, icon = scene["elements"][:2]
        chart = scene["elements"][5]
        scene = set_elements_colour_preset(scene, [layer["id"], icon["id"]], "day", "ink")
        scene = set_elements_colour_preset(scene, [layer["id"]], "night", "accent")
        scene = set_elements_colour_preset(scene, [chart["id"]], "day:zone:1", "accent")
        scene["watchBackgrounds"] = [blue]
        scene["elements"][0]["watchOptions"] = {"colours": [{**amber, "name": "Old scheme"}]}

        generated = self.generated(scene)
        settings = generated["DesignerWatchSettings.mc"]
        self.assertIn('["Background", ["Original", "Blue"]]', settings)
        self.assertIn('["Ink style", ["Original", "Amber"]]', settings)
        self.assertIn('["Accent style", ["Original", "Blue"]]', settings)
        self.assertNotIn('"Unused style"', settings)
        self.assertNotIn('"Old scheme"', settings)
        self.assertNotIn('"Colour scheme"', settings)
        view = generated["DesignerView.mc"]
        ink = [device_colour(0xAAAAAA), device_colour(amber["colour"])]
        accent = [device_colour(0xDDDDDD), device_colour(blue["nightColour"])]
        self.assertIn(f"_elements[0][6] = {ink}[selection]", view)
        self.assertIn(f"_elements[0][7] = {accent}[selection]", view)
        self.assertIn(f"_elements[1][6] = {[0xAAAAAA, amber['colour']]}[selection]", view)
        self.assertNotIn("_elements[1][7] =", view)
        self.assertIn("var palette0 = _elements[5][23] as Array<Number>;", view)
        self.assertIn(f"palette0[1] = {[0xCCCCCC, blue['colour']]}[selection]", view)
        self.assertNotIn("palette0[0] =", view)

    def test_named_style_choices_survive_renaming_by_id_and_are_validated(self):
        colour = {"name": "Amber", "colour": 0xE5A327, "nightColour": 0x914E03}
        palette = {"id": "ink", "name": "Ink", "colour": 0xFFFFFF, "watchColours": [colour]}
        scene = self.scene()
        scene = set_colour_presets(scene, [palette])
        element_id = scene["elements"][0]["id"]
        scene = set_elements_colour_preset(scene, [element_id], "both", "ink")
        self.assertEqual(scene["colourPresets"][0]["watchColours"], [colour])
        renamed = set_colour_presets(scene, [{**scene["colourPresets"][0], "name": "New ink"}])
        self.assertEqual(renamed["elements"][0]["colourPresetId"], "ink")
        settings = self.generated(renamed)["DesignerWatchSettings.mc"]
        self.assertIn('["New ink style", ["Original", "Amber"]]', settings)
        with self.assertRaisesRegex(ValueError, "unique name"):
            set_colour_presets(scene, [{**palette, "watchColours": [colour, {**colour, "name": " AMBER "}]}])

    def test_alternate_value_keeps_the_designed_box_and_original_restores_hug(self):
        scene = self.scene()
        scene["elements"][0]["boxSizing"] = "hug"
        scene["elements"][0]["watchOptions"] = {"data": ["weeklyWalk"]}
        generated = self.generated(scene)
        self.assertIn("_elements[0][19] = [true, false][selection]", generated["DesignerView.mc"])
        self.assertIn("_widgetTypes = [-5, 2];", generated["EpixCanvasComplications.mc"])

    def test_independent_graph_choices_switch_renderers_and_keep_geometry(self):
        scene = self.scene()
        graph = scene["elements"][2]
        graph["watchOptions"] = {"graphs": ["walkWeek", "heartZones", "solarTimeline"]}
        checked = validate_scene(scene)
        self.assertEqual(checked, scene)

        generated = self.generated(checked)
        view = generated["DesignerView.mc"]
        self.assertIn('["Weekly steps graph", ["Weekly steps", "Weekly walking", "Heart-rate zones", "Solar timeline"]]',
                      generated["DesignerWatchSettings.mc"])
        self.assertIn('_elements[2][0] = ["stepsWeek", "walkWeek", "heartZones", "solarTimeline"][selection];', view)
        self.assertIn('_elements[2][10] = ["bars", "bars", "zones", "solar"][selection];', view)
        self.assertIn("colours.size() == 0 ? colour : colours[i]", view)
        self.assertNotIn("_elements[2][2] =", view)
        self.assertNotIn("_elements[2][4] =", view)
        self.assertNotIn("_elements[0][0] =", view)
        complications = generated["EpixCanvasComplications.mc"]
        self.assertIn("_slotTypes = [-5, 2, 13, 18];", complications)
        self.assertIn("_widgetTypes = [-5, 2];", complications)

        converted = convert_device(checked, "fr165m")
        self.assertEqual(converted["elements"][2]["watchOptions"], graph["watchOptions"])
        original = deepcopy(checked)
        original["elements"][2].pop("watchOptions")
        self.assertEqual(self.generated(checked, proof=True), self.generated(original, proof=True))

    def test_graph_alternatives_must_fit_the_box_and_be_distinct_graphs(self):
        for source, width, height, alternatives in (
            ("heartZones", 24, 8, ["stepsWeek"]),
            ("heartZones", 25, 2, ["solarTimeline"]),
            ("stepsWeek", 25, 8, ["stepsWeek"]),
            ("stepsWeek", 25, 8, ["heartZones", "heartZones"]),
            ("stepsWeek", 25, 8, ["secondsRing"]),
            ("steps", 25, 8, ["heartZones"]),
        ):
            with self.subTest(source=source, width=width, height=height, alternatives=alternatives):
                scene = self.scene()
                graph = scene["elements"][2]
                graph.pop("activityId")
                graph.update(source=source, width=width, height=height, watchOptions={"graphs": alternatives})
                if source == "steps":
                    graph["boxSizing"] = "fixed"
                with self.assertRaisesRegex(ValueError, "alternate graphs|too small"):
                    validate_scene(scene)

    def test_authored_swap_preserves_layer_geometry_and_changes_linked_icons_with_their_data(self):
        scene = add_activity(self.scene(), "heartRate", {"icon": True})
        rows = scene["elements"]
        rows[5].update(x=95, y=165, colour=0xAA8844, visible="night")
        rows[5]["boxSizing"] = "fixed"
        rows[6].update(x=64, y=167, width=28, height=30, colour=0xAA8844, visible="night")
        rows[0]["watchOptions"] = {"swaps": [rows[5]["id"], rows[3]["id"]],
                                   "hiddenSwaps": [rows[3]["id"]], "hide": True}
        rows[3]["watchOptions"] = {"seconds": True}

        generated = self.generated(scene)
        settings = generated["DesignerWatchSettings.mc"]
        self.assertIn('["Daily steps layer", ["Original", "Heart rate", "Time with seconds", "Hide"]]', settings)
        view = generated["DesignerView.mc"]
        self.assertIn("_swapHidden as Array<Boolean> = [false, false, false, true, false, false, false];", view)
        self.assertIn("_swapHidden[0] = [false, true, true, true][selection]", view)
        self.assertIn("_swapHidden[1] = [false, true, true, true][selection]", view)
        self.assertIn("_swapHidden[3] = [true, true, false, true][selection]", view)
        self.assertIn("_swapHidden[5] = [false, false, true, true][selection]", view)
        self.assertIn("_swapHidden[6] = [false, false, true, true][selection]", view)
        self.assertNotIn("_swapHidden[2] =", view)  # The linked graph stays independent.
        self.assertIn('["heartRate", 0, 95, 165,', view)
        self.assertRegex(view, r'\["heartIcon", \d+, 64, 167, 28,')
        self.assertIn('_elements[3][0] = ["timeSeconds", "time"][selection]', view)
        self.assertIn("if (_swapHidden[i] || element[8] == 3 || (element[8] == 1 && night)", view)
        self.assertIn("_slotTypes = [2, 18];", generated["EpixCanvasComplications.mc"])

        proof = self.generated(scene, proof=True)
        self.assertNotIn("DesignerWatchSettings.mc", proof)
        self.assertIn("_swapHidden as Array<Boolean> = [false, false, false, true, false, false, false];",
                      proof["DesignerView.mc"])
        self.assertIn("if (_swapHidden[i] || (element[8] == 1 && night)", proof["DesignerView.mc"])
        self.assertNotIn("_swapHidden[5] =", proof["DesignerView.mc"])

    def test_hide_only_keeps_the_original_for_initial_render_and_uses_separate_seconds_settings(self):
        scene = self.scene()
        scene["elements"][4]["watchOptions"] = {"seconds": True, "hide": True}
        result = self.generated(scene)
        self.assertIn('["Seconds layer", ["Original", "Hide"]]', result["DesignerWatchSettings.mc"])
        self.assertIn("_swapHidden as Array<Boolean> = [false, false, false, false, false];",
                      result["DesignerView.mc"])
        self.assertIn("_swapHidden[4] = [false, true][selection]", result["DesignerView.mc"])
        self.assertIn("_elements[4][8] = [0, 3][selection]", result["DesignerView.mc"])
        self.assertNotIn("_swapHidden", self.generated(scene, proof=True)["DesignerView.mc"])

    def test_proof_and_empty_settings_keep_the_original_native_renderer(self):
        base = self.scene()
        scene = deepcopy(base)
        scene["watchBackgrounds"] = []
        scene["elements"][0]["watchOptions"] = {"data": [], "colours": []}
        self.assertEqual(self.generated(scene), self.generated(base))

        scene["elements"][0]["watchOptions"] = {"data": ["heartRate"]}
        scene["elements"][3]["watchOptions"] = {"seconds": True}
        self.assertEqual(self.generated(scene, proof=True), self.generated(base, proof=True))
