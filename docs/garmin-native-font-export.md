# Native Garmin font export

Enabled on 29 October 2026. Garmin `.fnt` resources are the production text backend;
the temporary coloured-glyph bitmap exporter and prototype adapter are removed.

## Shared assets and layout

Garmin SDK, included TTF and uploaded TTF/OTF files are build inputs. Native-size
font preparation produces canonical greyscale masks and integer glyph metrics. The canvas
mapping and Garmin resource writer both consume those assets; browser text
measurement does not determine watch coordinates.

The exporter writes `resources/designer-fonts/font-N.fnt` and a greyscale coverage
PNG for each used font style, plus `resources/designer-fonts.xml`. Only required
visible glyphs enter each resource. Spaces retain their canonical advance but do
not create zero-area font bitmaps. Half-size seconds use the same private glyph
codes and masks as the preview.

Garmin loads each font once during view initialisation. Drawing uses the shared
per-glyph positions, native `drawText`, transparent backgrounds and runtime colour
selection. Day/night colours share the same font resource. Text colours are
normalised to the preview's RGB565 values before code generation; ring colours
retain the existing shade-before-quantisation path.

Resource glyph `yoffset` is zero because canonical layout already supplies the
visible glyph origin. Punctuation baselines, divider positions, negative tracking,
clipping, layer order and power callbacks keep their existing layout rules. This
migration does not replace layout with Garmin whole-string measurement.

The native resource writer participates in mapping and application fingerprints,
so old preview tokens and cached native resources cannot silently cross rendering
versions.

## Resource guards

The 32 KiB application-heap allowance now estimates font metadata, font references,
cached glyph positions, proof rectangles, ring tables and scene elements. It does
not charge duplicate font data for different colours.

A separate 2 MiB font-coverage allowance reserves one byte per visible glyph pixel
plus per-glyph overhead. The declared graphics pool is 2 MiB on the Forerunner
165 Music and 3 MiB on the Epix Pro models. Font
styles are preloaded, so all used styles count towards that allowance. These are
conservative rejection estimates, not measured allocation peaks or hardware limits.

## Verification

- Build, lint and the full test suite pass.
- Representative production exports compile without warnings for 42, 47 and
  51 mm targets: a clock, mixed date/time and multiple styles/colours.
- Additional all-target builds cover full/half seconds, divider positions,
  negative spacing, width/thickness changes, all date sources, a blank scene and
  uploaded Arial text. Final representative builds include RGB565 normalisation;
  the font resource format is identical in both sets.
- Six 47 mm simulator cases pass explicit test summaries, each exercising day
  and night frames: the three representative cases plus edge formats, blank and
  uploaded-font scenes. Fonts are loaded through the production initialiser.
- Tests decode emitted coverage images and check glyph coordinates and advances
  against canonical masks, including half seconds and zero-area spacing. They also
  check colour-independent resources, palette normalisation, unchanged input
  scenes and fingerprint invalidation.
- The normal `npm run export:garmin` command compiled an installable 47 mm
  programme from the scene definition on disk.

No screenshots, rendered UI inspection or native raster comparisons were performed.
Visual pixel parity, physical-watch memory peaks and battery behaviour remain
unverified. Native rendering may quantise blended colours differently from browser
canvas; shared coverage and coordinates alone do not establish pixel parity.

Measured data: [production results](audits/garmin-native-font-production-results.json).
The earlier [font-rendering audit](audits/garmin-font-rendering.md) and its data
remain historical comparison evidence.

## Repeat checks

Use fresh output directory names. The audit commands now exercise production
native-font output once per scene; they do not rebuild the retired bitmap backend.

```sh
npm run build
npm run lint
npm test
python3 garmin/tools/audit_font_rendering.py --out /tmp/deets-production-font-builds-new
# Start the Garmin simulator before running its CLI tests.
python3 garmin/tools/audit_font_runtime.py --out /tmp/deets-production-font-runtime-new
npm run export:garmin -- --out /tmp/Deets-native-fonts-new.prg
```

Both audit tools refuse existing output directories. Generated projects remain
isolated. Signing-key contents are never read; only the path goes to Garmin's
compiler. The runtime audit reads test output and heap snapshots, not pixels.

## Default font and edge coverage

Deets defaults to JetBrains Mono Regular. Existing JetBrains Mono NL Thin selections
appear as **Thin** under **JetBrains Mono**. Deets replaces the retired Garmin Roboto Condensed font
with JetBrains Mono Regular when opening an editable design. This can change
the size of boxes that hug the text. Newly added dates start in the current
watch family and retain independent typography controls.

Deets compiles bundled and uploaded fonts to subsetted resources using the
same native layout as the editor. Width, thickness and spacing remain editable.

Courier Prime Sans, IBM Plex Mono, Source Code Pro and Space Mono use a uniform
character advance, including spaces. The JetBrains Mono options keep their
existing spacing.
The upstream TrueType styles are bundled under SIL Open Font License 1.1
with each licence in the corresponding directory.

- JetBrains Mono styles from the [JetBrains release tree](https://github.com/JetBrains/JetBrainsMono/tree/19371302b95d218af43299bce79ddbddd0bc364d/fonts/ttf).
- Courier Prime Sans, version 3.020, designed by Alan Dague-Greene for John August. [Quote-Unquote Apps release](https://quoteunquoteapps.com/courierprime/downloads/courier-prime-sans.zip).
- IBM Plex Mono in the [Google Fonts catalogue](https://github.com/google/fonts/tree/5026800714d07231937d92eb4cceabf06e05d74e/ofl/ibmplexmono).
- Source Code Pro in the [Adobe release tree](https://github.com/adobe-fonts/source-code-pro/tree/803b7e23ec97ae58b6232ea76519a76d428ba268/TTF).
- Space Mono in the [Google Fonts catalogue](https://github.com/google/fonts/tree/5026800714d07231937d92eb4cceabf06e05d74e/ofl/spacemono).

Rasterisation now retains 16 levels of coverage at native size, including through
thickness edits and half-size seconds sampling. Font resources enable Garmin's
`antialias` option. The previous renderer discarded coverage in both rasterisation
and resource compilation; changing the typeface alone could not fix those edges.
The renderer version changes so refresh regenerates earlier binary assets.

Build, lint and the full test suite were rerun for this update. An additional mixed
scene with Garmin time/date, half-size seconds and a styled uploaded font compiled
without warnings for all three targets. Its 47 mm simulator test also passed 24
changing frames in each day/night mode, with a maximum sampled application heap
of 46,704 bytes including the test harness. This is not a peak graphics-memory or
battery measurement. Visual appearance, native raster parity and physical-watch
battery behaviour remain for user review.

## Anti-aliased seconds ticks

Seconds-ring ticks now use the same shared coverage-resource mechanism as text.
Each rotated rectangle is clipped analytically against native pixel cells; its
covered area supplies 16-level edge coverage rather than an on/off centre test.
Preview operations and native glyph resources consume those same masks. Tick
hierarchy, clearance fitting, stretching, layer order and brightness rules remain.
By default the outer tick tips now meet the watch-face boundary, without the old
four-pixel inset. Explicit clearance fitting still follows the selected guide.

One atlas and a compact 60-position table are shared per distinct geometry,
independent of colour. Fonts load during initialisation. The exported glyph
metrics reserve cropped tick-sized cells; watch-sized line heights/advances can
exhaust Garmin's graphics pool even for small masks. Empty ticks are skipped.
Both VM estimates and the graphics-coverage guard include the resources.

A mixed scene with ordinary, clearance-fitted and stretched rings plus Garmin text
compiled without warnings on all three sizes. Its 47 mm simulator check passed
day/night frames, with a maximum sampled application heap of 64,240 bytes including
the test harness. Coverage tests check analytic areas, cropped resource pixels,
positions, shared colours and native-size bounds. Native framebuffer parity,
visual appearance and hardware power consumption remain unverified.

## Independent element boxes

The right element sidebar exposes X, Y, width and height in native pixels. Numeric
fields apply on blur or Enter, accept bounded arithmetic with precedence and
parentheses, and round the final result to a whole pixel. There is no Apply button. Expressions are parsed as arithmetic; no script
evaluation or dependencies are used. Invalid dimensions remain subject to the
existing screen, circle and chart constraints.

Text dimensions set `boxSizing: "fixed"`. The box clips glyphs without scaling
them, and survives font refresh, typography changes and clock/date format edits.
Native and preview clipping both use the explicit box height. Automatic text
bounds still reserve the widest live value, which can leave horizontal space
around narrower times. Fit automatically now selects `boxSizing: "hug"`: it trims
all four sides to the visible preview glyph ink, preserving the integer centre.
Hugging survives font/format changes. At runtime Garmin recomputes and caches ink
bounds when the text changes, so wider times grow around the same centre instead
of being clipped to the narrower sample. Manually editing dimensions returns to
fixed clipping. Switching a fixed text element to a ring restores square ring geometry.

Build, lint and 197 tests passed for this update. A scene with clipped combined
time/half-seconds, a taller date box and a bottom-aligned divider compiled on all
three targets; its 47 mm simulator day/night drawing test passed. Visual UI and
native raster parity remain unverified by the agent.

For the hugging update, tests cover all 1,440 HH:MM values without losing glyph
coverage, as well as date, divider, half-seconds and font refresh. Native tests
exercise dynamic time/date samples in day/night modes. Visual appearance and
framebuffer parity remain for user review.
