# Deets

Deets is a local editor for Garmin watch faces. Arrange clocks, dates, live
readings, graphs and your own icons on a native-pixel canvas, then export the
design as a Garmin `.prg` or send it to a supported watch over Bluetooth from
macOS.

## Screenshots

### Edit mode

![Deets picture: light theme, edit mode](./public/screenshots/deets-light-edit.png)

### Preview mode

![Deets picture: dark theme, edit mode](./public/screenshots/deets-dark-preview.png)

## Run locally

Install Node.js 26, Python 3 and ImageMagick (`magick`), then run:

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). JetBrains Mono, Courier
Prime Sans, IBM Plex Mono, Source Code Pro and Space Mono are included in the
repository.

## Supported watches

Editing and Garmin export are currently limited to two watch models, with four
targets in **Canvas → Target watch**.

- Garmin epix Pro (Gen 2), in 42 mm, 47 mm and 51 mm.
- Garmin Forerunner 165 Music.

## Save and export

- **Save design** keeps a copy in this browser. Use **Saved designs** to reopen
  it. Choose **Download editable design** in the Save dialogue for a portable
  `.deets.json` backup. Keep the original files for any custom fonts.
- **Export Garmin** compiles the current design. Export requires Java 17, the
  Garmin Connect IQ SDK and a developer signing key. Copy the exported `.prg`
  to `GARMIN/APPS` on the matching watch.
- **Send to watch** is experimental and macOS-only. A native Swift helper uses
  Apple’s Core Bluetooth to transfer the signed `.prg`. Sending uses the same
  Garmin toolchain as export and requires Xcode Command Line Tools to build
  the helper on first use. Hardware testing has covered transfer on an epix
  Pro (Gen 2) 47 mm. See the [Bluetooth setup and test status](docs/wireless-sync.md#physical-acceptance)
  for installation observations and the remaining device checks.
- **Import design** reopens a `.deets.json` file or a Deets `.prg` with embedded
  design data.

## Development

Run `npm run build`, `npm run lint` and `npm test` to check changes. The CLI
exports the default design in `src/watch/scene.ts` with
`npm run export:garmin -- --out /absolute/path/Deets.prg`.

The [macOS CI job](.github/workflows/ci.yml) also compiles and runs the Swift
sender fixtures. They exercise message framing, watch identification, uploads
and installed-face discovery using simulated watch replies, without Bluetooth
hardware.

Run `npm run test:browser` for the same core browser checks as pull request CI.
It uses Chrome, Python and ImageMagick to exercise editing, undo, draft recovery
and cross-tab saves. Run `npm run test:workflow` with the Garmin toolchain and a
developer signing key for the signed Export and Send to watch round trips as
well. Both commands use a temporary browser profile and downloads folder.
Set `CHROME_PATH` to use a Chrome executable outside the default macOS location.

## Documentation

- [Editor guide](docs/editor-guide.md) for controls, live readings, saving designs
  and Garmin toolchain setup.
- [Native Garmin fonts](docs/garmin-native-font-export.md) for rendering and font
  resources.
- [Export pixel comparison](docs/export-visual-testing.md) for simulator testing.
