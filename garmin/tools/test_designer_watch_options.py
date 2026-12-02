import copy
import unittest

from designer_device import convert_device
from designer_model import font_pack, validate_scene
from designer_typography import set_clock_source


class WatchOptionsTests(unittest.TestCase):
    def design(self):
        def element(identity, source, font="widget", **options):
            return {
                "id": identity, "source": source, "font": font, "x": 120, "y": 150,
                "width": 54, "height": font_pack("epix2pro47mm")["fonts"][font]["height"],
                "align": "centre", "colour": 0xFFFFFF, "nightColour": 0xC0C0C0,
                "visible": "both", **options,
            }

        return {
            "version": 2, "name": "Opt-in settings", "device": "epix2pro47mm", "background": 0,
            "elements": [
                element("time", "timeSeconds", "time", boxSizing="fixed"),
                element("steps", "steps", boxSizing="fixed"),
                element("stepsIcon", "stepsIcon", activityId="steps", height=14, width=14),
            ],
        }

    def test_old_designs_have_no_choices_and_alternatives_preserve_base_geometry(self):
        design = validate_scene(self.design())
        self.assertNotIn("watchBackgrounds", design)
        self.assertTrue(all("watchOptions" not in element for element in design["elements"]))

        configured = copy.deepcopy(design)
        colour = {"name": "Amber", "colour": 0xE5A327, "nightColour": 0x914E03}
        configured["watchBackgrounds"] = [colour]
        configured["elements"][0]["watchOptions"] = {"seconds": True}
        configured["elements"][1]["watchOptions"] = {"data": ["heartRate", "temperature"], "colours": [colour]}
        checked = validate_scene(configured)
        self.assertEqual(checked, configured)
        stripped = copy.deepcopy(checked)
        stripped.pop("watchBackgrounds")
        for element in stripped["elements"]:
            element.pop("watchOptions", None)
        self.assertEqual(stripped, design)

        converted = convert_device(checked, "fr165m")
        self.assertEqual(converted["watchBackgrounds"], [colour])
        self.assertEqual(converted["elements"][0]["watchOptions"], {"seconds": True})
        self.assertEqual(converted["elements"][1]["watchOptions"], configured["elements"][1]["watchOptions"])

    def test_invalid_choices_are_rejected(self):
        colour = {"name": "Amber", "colour": 0xE5A327, "nightColour": 0x914E03}
        for index, options in (
            (1, {"seconds": True}),
            (0, {"seconds": False}),
            (0, {"data": ["steps"]}),
            (1, {"data": ["steps"]}),
            (1, {"data": ["stepsIcon"]}),
            (1, {"data": ["temperature", "temperature"]}),
            (1, {"data": [["heartRate"]]}),
            (1, {"colours": [colour, {**colour, "name": " amber "}]}),
            (1, {"colours": [{**colour, "name": "Original"}]}),
            (1, {"colours": [{**colour, "nightColour": 0x1000000}]}),
        ):
            with self.subTest(options=options):
                design = self.design()
                design["elements"][index]["watchOptions"] = options
                with self.assertRaises(ValueError):
                    validate_scene(design)

    def test_clock_change_removes_an_inapplicable_seconds_control(self):
        design = self.design()
        colour = {"name": "Amber", "colour": 0xE5A327, "nightColour": 0x914E03}
        design["elements"][0]["watchOptions"] = {"seconds": True, "colours": [colour]}
        changed = set_clock_source(design, "time", "time")
        self.assertEqual(changed["elements"][0]["watchOptions"], {"colours": [colour]})


if __name__ == "__main__":
    unittest.main()
