"""Library replacements are built, positioned, and linked in one native request."""

from copy import deepcopy
import unittest

import bridge
from designer_activity import add_activity
from designer_watch_options import inactive_swap_ids


class LibrarySwapTests(unittest.TestCase):
    def base(self):
        return {"version": 2, "name": "Library swaps", "device": "epix2pro47mm",
                "background": 0, "edgeInset": 20, "elements": []}

    def dispatch(self, scene, anchor="steps", **choice):
        return bridge.dispatch({"operation": "add-swap", "payload": {
            "scene": scene, "anchorId": anchor, **choice,
        }})

    def test_value_with_linked_icon_reuses_both_boxes_and_keeps_the_original_graph(self):
        scene = add_activity(self.base(), "steps", {"graph": True})
        value, icon, graph = scene["elements"]
        value.update(x=116, y=168, width=135, height=29, boxSizing="fixed", watchOptions={"hide": True})
        icon.update(x=160, y=125, width=23, height=17)
        original = deepcopy(scene)

        result = self.dispatch(scene, source="heartRate")
        edited = result["scene"]
        replacement, replacement_icon = edited["elements"][-2:]
        self.assertEqual(scene, original)
        self.assertEqual(edited["elements"][2], graph)
        self.assertEqual(edited["elements"][0]["watchOptions"], {"hide": True, "swaps": [replacement["id"]], "hiddenSwaps": [replacement["id"]]})
        self.assertEqual(replacement["source"], "heartRate")
        self.assertEqual(replacement_icon["source"], "heartIcon")
        self.assertEqual(replacement_icon["activityId"], replacement["id"])
        for actual, expected in [(replacement, value), (replacement_icon, icon)]:
            self.assertEqual([actual[key] for key in ("x", "y", "width", "height")],
                             [expected[key] for key in ("x", "y", "width", "height")])
        self.assertEqual(inactive_swap_ids(edited), {replacement["id"], replacement_icon["id"]})
        self.assertTrue(set(inactive_swap_ids(edited)).isdisjoint(operation["elementId"] for operation in result["ops"]))

    def test_activity_swap_does_not_add_unrequested_parts_and_can_repeat_the_same_source(self):
        scene = add_activity(self.base(), "steps", {"icon": False})
        first = self.dispatch(scene, source="steps")["scene"]
        second = self.dispatch(first, source="steps")["scene"]
        self.assertEqual([element["id"] for element in second["elements"]], ["steps", "steps-2", "steps-3"])
        self.assertEqual(second["elements"][0]["watchOptions"],
                         {"swaps": ["steps-2", "steps-3"], "hiddenSwaps": ["steps-2", "steps-3"]})

    def test_imported_mask_and_full_rectangle_fill_are_portable_alternatives(self):
        scene = add_activity(self.base(), "steps", {"icon": False})
        icon = {"name": "Mark", "width": 2, "height": 2, "bits": "a0"}
        edited = self.dispatch(scene, icon=icon)["scene"]
        replacement = edited["elements"][-1]
        self.assertEqual(replacement["icon"], icon)
        self.assertEqual((replacement["width"], replacement["height"]), (2, 2))
        filled = self.dispatch(edited, source="areaFill")["scene"]
        fill = filled["elements"][-1]
        anchor = filled["elements"][0]
        self.assertEqual(fill["areaFill"]["rectangles"], [[0, 0, anchor["width"], anchor["height"]]])
        for key in ("x", "y", "width", "height"):
            self.assertEqual(fill[key], anchor[key])
        self.assertEqual(inactive_swap_ids(filled), {replacement["id"], fill["id"]})

    def test_incompatible_graph_box_retains_the_library_size(self):
        scene = add_activity(self.base(), "heartZones")
        scene["elements"][0].update(width=17, height=8)
        replacement = self.dispatch(scene, anchor="heartZones", source="stepsWeek")["scene"]["elements"][-1]
        self.assertEqual((replacement["width"], replacement["height"]), (112, 24))

    def test_rejects_invalid_roots_limits_masks_and_ambiguous_requests_without_mutation(self):
        scene = add_activity(self.base(), "steps")
        original = deepcopy(scene)
        for payload in (
            {"anchorId": "stepsIcon", "source": "heartRate"},
            {"anchorId": "missing", "source": "heartRate"},
            {"anchorId": "steps", "source": "missing"},
            {"anchorId": "steps", "icon": {"name": "Bad", "width": 1, "height": 1, "bits": "00"}},
            {"anchorId": "steps", "source": "heartRate", "icon": {}},
        ):
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                bridge.dispatch({"operation": "add-swap", "payload": {"scene": scene, **payload}})
        self.assertEqual(scene, original)

        for index in range(8):
            scene["elements"].append({**scene["elements"][0], "id": f"value-{index}"})
        scene["elements"][0]["watchOptions"] = {"swaps": [f"value-{index}" for index in range(8)]}
        with self.assertRaisesRegex(ValueError, "up to eight"):
            self.dispatch(scene, source="heartRate")
        with self.assertRaisesRegex(ValueError, "existing Element swap layer"):
            self.dispatch(scene, anchor="value-0", source="heartRate")

        for index in range(29):
            scene["elements"].append({**original["elements"][0], "id": f"more-{index}"})
        scene["elements"][0].pop("watchOptions")
        with self.assertRaisesRegex(ValueError, "2 element slots"):
            self.dispatch(scene, source="heartRate")
        self.assertEqual(len(self.dispatch(scene, source="stepsIcon")["scene"]["elements"]), 40)
