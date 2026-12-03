import copy
import unittest

from bridge import layout
from designer_actions import copy_element, delete_element
from designer_activity import add_activity, set_activity_graph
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

    def test_authored_alternatives_use_own_boxes_and_linked_icon_visibility(self):
        scene = self.design()
        anchor = {**scene["elements"][1], "id": "label", "source": "label", "text": "ALT"}
        anchor["watchOptions"] = {"swaps": ["steps"], "hide": True}
        scene["elements"].append(anchor)
        checked = validate_scene(scene)
        for night in (False, True):
            mapped = layout({"scene": checked, "night": night})
            self.assertEqual({area["id"] for area in mapped["areas"]}, {"label", "time", "steps", "stepsIcon"})
            self.assertEqual({op["elementId"] for op in mapped["ops"]}, {"label", "time", "steps", "stepsIcon"})
        anchor["watchOptions"]["hiddenSwaps"] = ["steps"]
        checked = validate_scene(scene)
        mapped = layout({"scene": checked})
        self.assertEqual({op["elementId"] for op in mapped["ops"]}, {"label", "time"})
        self.assertEqual({area["id"] for area in mapped["areas"]}, {"label", "time"})
        duplicated = copy_element(checked, "label")
        self.assertEqual(duplicated["elements"][-1]["watchOptions"], {"hide": True})
        deleted = delete_element(checked, "steps")
        self.assertEqual(deleted["elements"][-1]["watchOptions"], {"hide": True})
        self.assertNotIn("activityId", deleted["elements"][1])
        self.assertTrue(any(op["elementId"] == "stepsIcon" for op in layout({"scene": deleted})["ops"]))

    def test_swap_members_cannot_be_self_linked_duplicated_or_missing(self):
        for first, second, icon in (
            (["time"], [], False),
            (["missing"], [], False),
            (["stepsIcon"], [], False),
            (["steps"], ["time"], False),
            (["steps"], [], True),
        ):
            with self.subTest(first=first, second=second, icon=icon):
                scene = self.design()
                scene["elements"][0]["watchOptions"] = {"swaps": first}
                if second:
                    scene["elements"][1]["watchOptions"] = {"swaps": second}
                if icon:
                    scene["elements"][2]["watchOptions"] = {"hide": True}
                with self.assertRaisesRegex(ValueError, "existing layer|only one Element swap"):
                    validate_scene(scene)

    def test_initially_hidden_replacements_must_be_distinct_assigned_roots(self):
        for hidden in ("steps", ["steps", "steps"], ["stepsIcon"], ["invalid"], [["steps"]]):
            with self.subTest(hidden=hidden):
                scene = self.design()
                scene["elements"][0]["watchOptions"] = {"swaps": ["steps"], "hiddenSwaps": hidden}
                with self.assertRaisesRegex(ValueError, "distinct members of the same swap"):
                    validate_scene(scene)

    def test_removing_activity_graph_releases_its_swap_reference(self):
        scene = add_activity(self.design(), "floors", {"value": True, "graph": True})
        anchor = scene["elements"][0]
        parent, graph = scene["elements"][-2:]
        anchor["watchOptions"] = {"swaps": [graph["id"]], "hiddenSwaps": [graph["id"]]}
        scene = set_activity_graph(scene, parent["id"], False)
        self.assertNotIn("watchOptions", scene["elements"][0])


if __name__ == "__main__":
    unittest.main()
