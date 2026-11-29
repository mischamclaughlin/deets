# Deets

Deets is a local editor for Garmin watch faces. Arrange clocks, dates, live
readings, graphs and your own icons on a native-pixel canvas, then export the
design as a Garmin `.prg` or upload to you watch wirelessly.

## Screenshots

### Preview mode

![Deets picture: light theme, preview mode](./public/screenshots/deets-light-preview.png)

### Edit mode

![Deets picture: dark theme, edit mode](./public/screenshots/deets-dark-edit.png)

## Run locally

Install Node.js 26, Python 3 and ImageMagick (`magick`), then run:

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). In **Canvas → Target watch**,
choose a Garmin epix Pro (Gen 2) in 42, 47 or 51 mm, or the Forerunner 165 Music.
JetBrains Mono, Courier Prime Sans, IBM Plex Mono, Source Code Pro and Space Mono
are included in the repository.

## Save and export

- **Save design** keeps a copy in this browser. Use **Saved designs** to reopen
  it. Choose **Download editable design** in the Save dialogue for a portable
  `.deets.json` backup. Keep the original files for any custom fonts.
- **Export Garmin** compiles the current design. Export requires Java 17, the
  Garmin Connect IQ SDK and a developer signing key. Copy the exported `.prg`
  to `GARMIN/APPS` on the matching watch.
- **Send to watch** uses experimental direct Bluetooth on macOS for the
  epix Pro (Gen 2) and Forerunner 165 Music. See the [Bluetooth setup and test status](docs/wireless-sync.md).
- **Import design** reopens a `.deets.json` file or a Deets `.prg` with embedded
  design data.

## Development

Run `npm run build`, `npm run lint` and `npm test` to check changes. The CLI
exports the default design in `src/watch/scene.ts` with
`npm run export:garmin -- --out /absolute/path/Deets.prg`.

Run `npm run test:workflow` with Chrome and the Garmin toolchain installed to
exercise the editor toolbar, cross-tab saves, draft recovery and compiled
file re-import. The check uses a temporary browser profile and downloads folder.
Set `CHROME_PATH` to use a Chrome executable outside the default macOS location.

## Documentation

- [Editor guide](docs/editor-guide.md) for controls, live readings, saving designs
  and Garmin toolchain setup.
- [Native Garmin fonts](docs/garmin-native-font-export.md) for rendering and font
  resources.
- [Export pixel comparison](docs/export-visual-testing.md) for simulator testing.
