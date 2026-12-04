"""Bundled default fonts and legacy font migration."""
import base64
import copy
import os
import tempfile
import unittest
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from pathlib import Path
from unittest.mock import patch

import designer_typography as typography
import test_designer_typography as fixtures


def styled_coverage(family, thickness):
    # Give the thinnest cuts enough pixels to survive erosion.
    size = 96 if thickness < 0 else 70
    with tempfile.TemporaryDirectory() as directory, patch.object(typography, 'CACHE', Path(directory)):
        _, record = typography.generate('epix2pro47mm', {
            'family': family, 'size': size, 'width': 125,
            'thickness': thickness, 'letterSpacing': -2})
        _, _, alpha = typography._raw(base64.b64decode(record['image']))
        return set(alpha), record['font']['coverageBits']


def monospace_and_restore(family):
    scene = typography.set_watch_font(fixtures.TypographyTests().scene(), family)
    scene = typography.add_data_text(typography.add_date(scene), 'label')
    glyph_metrics = []
    for element in scene['elements']:
        glyphs = typography.load(element['font'], scene['device'])['font']['glyphs'].values()
        glyph_metrics.append((
            {glyph['xadvance'] for glyph in glyphs},
            any(glyph['xoffset'] > 0 for glyph in glyphs),
        ))
    with tempfile.TemporaryDirectory() as directory, patch.object(typography, 'CACHE', Path(directory)):
        restored = typography.refresh_fonts(scene)
    return glyph_metrics, restored, scene


class FontDefaultTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Each process can rasterise fonts with its own patched cache.
        cls.pool = ProcessPoolExecutor(
            max_workers=min(4, os.cpu_count() or 1), mp_context=get_context('spawn'))
        cls.addClassCleanup(cls.pool.shutdown)

    def test_default_scene_refresh_uses_mono_and_is_idempotent(self):
        original = fixtures.TypographyTests().scene()
        before = copy.deepcopy(original)
        changed = typography.refresh_fonts(original)
        self.assertEqual(original, before)
        self.assertEqual(changed['fontFamily'], 'time')
        self.assertEqual(changed['elements'][0]['typography']['family'], 'time')
        self.assertEqual(typography.refresh_fonts(changed), changed)
        date = typography.add_date(changed)['elements'][-1]
        self.assertEqual(date['typography']['family'], 'time')

    def test_refresh_migrates_retired_font_without_its_cache(self):
        scene = typography.refresh_fonts(fixtures.TypographyTests().scene())
        scene = typography.add_data_text(scene, 'label')
        scene['fontFamily'] = 'garmin'
        for element in scene['elements']:
            element['font'] = 'generated:' + '0' * 64
            element['typography']['family'] = 'garmin'
        label = scene['elements'][-1]
        label['boxSizing'] = 'fixed'
        before = copy.deepcopy(scene)
        with tempfile.TemporaryDirectory() as directory, patch.object(typography, 'CACHE', Path(directory)):
            changed = typography.refresh_fonts(scene)
            self.assertEqual(typography.refresh_fonts(changed), changed)
        self.assertEqual(scene, before)
        self.assertEqual(changed['fontFamily'], 'time')
        for original, migrated in zip(scene['elements'], changed['elements']):
            self.assertEqual(migrated['typography'], {**original['typography'], 'family': 'time'})
            self.assertNotEqual(migrated['font'], original['font'])
        for key in ('x', 'y', 'width', 'height', 'boxSizing', 'text'):
            self.assertEqual(changed['elements'][-1][key], label[key])

    def test_refresh_preserves_explicit_family_and_independent_fonts(self):
        scene = typography.set_watch_font(fixtures.TypographyTests().scene(), 'widget')
        scene = typography.add_date(scene)
        scene = typography.apply(scene, 'date', {**scene['elements'][-1]['typography'], 'family': 'time'})
        changed = typography.refresh_fonts(scene)
        self.assertEqual(changed['fontFamily'], 'widget')
        self.assertEqual(changed['elements'][-1]['typography']['family'], 'time')

    def test_all_families_keep_partial_coverage_after_styling(self):
        cases = {
            (family, thickness): self.pool.submit(styled_coverage, family, thickness)
            for family in typography.INCLUDED_FONTS for thickness in (-1, 0, 1)
        }
        for (family, thickness), future in cases.items():
            with self.subTest(family=family, thickness=thickness):
                alpha, bits = future.result()
                self.assertTrue(any(0 < value < 255 for value in alpha))
                self.assertTrue(alpha <= set(range(0, 256, 17)))
                self.assertEqual(bits, 4)

    def test_bundled_monospace_fonts_keep_equal_advances_and_restore_without_cache(self):
        cases = {
            family: self.pool.submit(monospace_and_restore, family)
            for family in sorted(typography.FIXED_ADVANCE_FONTS)
        }
        for family, future in cases.items():
            with self.subTest(family=family):
                glyph_metrics, restored, scene = future.result()
                for advances, padded in glyph_metrics:
                    self.assertEqual(len(advances), 1)
                    self.assertTrue(padded)
                self.assertEqual(restored, scene)


if __name__ == '__main__':
    unittest.main()
