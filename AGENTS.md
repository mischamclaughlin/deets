# deets

## Working agreement

- Use British English in responses, project prose and comments.
- Prefer correctness, maintainability, sound architecture and the user outcome.
  Do not treat estimated human implementation time as a major disadvantage.
- The user handles visual review. Do not take screenshots, inspect rendered UI,
  or spend credits on visual verification unless the user explicitly asks.
  Opening the local app beside the chat is allowed and does not authorise
  visual inspection. Report visual behaviour as unverified by the agent.
- Use CLI tools, APIs and deterministic checks for verification. Use Computer
  Use only for desktop UI state that cannot be accessed reliably another way;
  prefer browser-control tools for web interfaces when explicitly requested.
- After code changes, run the cheapest relevant deterministic checks. Keep
  proposed, statically checked, automatically tested, visually verified,
  deployed and confirmed-current claims distinct.
- Use the minimum number of subagents for substantial independent tasks or
  noisy exploration that benefits the main context. Keep simple or sequential
  work in the main agent and avoid concurrent edits to overlapping code.

## Local development

- Use Node.js 26, Python 3 and ImageMagick (`magick`). Install the locked
  dependencies with `npm ci`. Native compilation also needs Java 17, the
  Connect IQ SDK and a Garmin developer signing key.
- Run `npm run dev` at `http://127.0.0.1:5173`. Reuse an existing server when
  available. When asked, open that address in a browser tab beside the chat
  without inspecting its rendered contents.

## Project boundaries

Keep this project focused on local watch-face design, native-pixel inspection,
editable documents, exact Garmin export and experimental macOS Bluetooth
delivery. The supported targets are epix Pro (Gen 2) 42 mm, 47 mm and 51 mm,
and Forerunner 165 Music. Use the device catalogue in `shared/scene.ts` and
keep native profiles and Bluetooth product checks in sync with it.
Do not add unrelated navigation, accounts, cloud storage or simulator controls
without user direction.

## Design ethos

- Keep the studio calm, compact and precise: restrained colour, clear hierarchy,
  subtle borders, consistent rounded controls and useful spacing. Prefer concise
  labels and grouped controls over explanatory clutter or additional chrome.
- Call the studio themes **Light** and **Dark**. Match the equivalent Ouros
  canvases, sidebar surfaces, text colours and orange accent.
- Apply the selected app theme consistently to both sidebars, the workspace,
  library dialogue, inputs and feedback. Maintain contrast in hover, selected,
  disabled, invalid and keyboard-focus states. Reuse the semantic tokens in
  `src/watch/theme.css` rather than adding unrelated hard-coded colours.
- Switch Light/Dark with the single circular sun/moon button beside the brand.
  Give it an accessible action label and keyboard support. Use smooth colour
  and icon transitions, respecting `prefers-reduced-motion`.
- App appearance is independent of the watch's Day/Night preview. Changing the
  studio theme must never change scene colours, glyphs, geometry or export.
  Preserve the watch face itself unless the user explicitly edits its design.

## Editor behaviour

- `src/main.tsx` mounts `WatchEditor`. Document, Layers and Inspector are
  collapsible panes that can dock on either side of `WatchWorkspace`.
  Preserve focus, pending edits and scroll position when moving a pane by
  pointer or keyboard. Dock positions are browser preferences. Use the shared
  tooltip controls for contextual help.
- Every slider must have an editable numeric value beside it. Users can type a
  number or an arithmetic expression using `+`, `-`, `*`, `/` and parentheses
  (for example, `260 / 2` or `88 + 12`). Apply on Enter or blur; Escape cancels.
  Use the shared bounded arithmetic parser, round to the control's supported
  step, and enforce the same limits and disabled state as the slider. Invalid
  calculations must show an accessible error without changing the saved value.
  Keep units visible and use the shared `SliderValue` control consistently.

- The element Library shares category order/labels in `library-catalogue.ts`:
  Clock & date, Health & recovery, Activity, Training, Outdoors,
  Weather & sun, Device & text.
  The sidebar exposes every supported value/time/date variant, icon and graph,
  grouped under Values, Icons and Graphs. Browse keeps related parts together.
  `element-name.ts` owns visible names everywhere, including imported icon names
  and numbered duplicates; internal IDs must not appear as artwork names.
  `LibrarySection.tsx` provides keyboard-accessible collapsible groups and stores
  expansion as browser viewing preferences, outside design history/export.
  Health includes heart rate, Body Battery, stress and recovery time; weather
  additionally includes rain chance and wind speed/direction. Expanded health,
  activity, training, outdoor, device and weather readings share metadata in
  `shared/data-metrics.json`, consumed by `shared/data-metrics.ts` and native
  Python validation/export. Keep samples, labels, icon sources and live-format
  handling synchronised; preserve unavailable readings and unit conversions.
  Keep native provider values, fallbacks, subscriptions and glyph coverage
  synchronised.
- Keep Grid settings compact: paired horizontal/vertical additions with their
  curved toggles, followed by ring count, starting edge and spacing. Adding a
  guide must preserve existing guides and select the new line.
- For selected grid lines, Stretch sets the band width independently of Mirror.
  With Mirror off, grey out the inside of the selected stretched band. With
  Mirror on, retain the two clear boundary edges without the grey fill. Toggling
  Mirror must preserve stretch width and position; dragging moves both edges
  together. Keep straight, curved and ring bands inside the content boundary.
- Grid shading, selection, guides and area labels are browser-only annotations.
  The editable document carries grid settings. Keep guide drawing and selection
  out of the native raster and generated watch code.
- Canvas settings include independent Day and Night background colour pickers
  and hex inputs. They edit `scene.background` and optional
  `scene.nightBackground` through the native mapping and export path. Designs
  without a Night background use black in low power. Keep both colours
  independent of app themes and preserve device colour quantisation and
  stale-mapping rejection.

## Documents and editor state

- `useEditorHistory` owns the scene, grid and optional editor layout (layer
  locks and named groups), with bounded undo/redo. Keep theme, preview
  scenarios, selection and other viewing preferences outside document history.
  Preserve generation and revision guards so imports and history navigation
  reject stale asynchronous edits.
- Saved designs and recovery drafts live in browser-local storage. They share
  their document format with portable `.deets.json` downloads and editable
  Deets `.prg` imports. Keep editable downloads
  independent of browser storage and the Garmin compiler. Route opens through
  `prepareDesign` in `src/watch/design-file.ts` for structure, grid, layout
  and native font/scene validation. Custom font records reference their source
  by hash. Use the matching original file when a missing atlas needs rebuilding
  and its source is unavailable. Preserve the accepted document on failure.
- Preserve dirty outgoing work when switching documents. Saved records use
  revision checks across tabs. Surface stale saves with **Save a copy**.
  Draft cleanup must consume only the checkpoint that was handled, so another
  tab's newer recovery point survives.
- Group members remain independently editable. **Select group** selects the
  members for rigid movement. Respect layer locks and linked activity elements
  during movement and arrangement.
- Preserve multi-selection, layer ordering and batch operations. Validate scene
  batches atomically; a rejected member must not leave partial changes behind.
- Grid-area selection can combine neighbouring areas into a valid rectangle.
  Placement uses that rectangle as the element box without resizing its text;
  validate the result canonically and reject results if the scene or area changed.
- Text layers can have independent optional Day/Night opaque backgrounds and
  vertical alignment. These are scene properties that affect native pixels and
  export, unlike browser-only grid shading and selection.
- Custom icons use `SceneElement.icon`: a portable name, width/height (1–64) and
  row-major MSB-first binary coverage encoded as lowercase hex. `import-icon.ts`
  decodes local PNG/SVG artwork; `icon-mask.ts` trims and packs it. Original SVG
  markup never enters scenes. Canonical Python validation/rendering and the icon
  font exporter own final pixels, including resizing and Day/Night colours.
- SDK-backed watch casing artwork and screen rectangles are presentation only.
  Keep them outside scene geometry, native mapping and Garmin export coordinates.

## Garmin export and delivery

- `src/watch/scene.ts` supplies the initial scene and CLI export. The toolbar
  captures the scene at click time and compiles it with its validated mapping
  token. **Export Garmin** also captures the grid and optional layer layout.
  **Send to watch** currently captures only the scene, so re-importing its
  programme restores a default grid and loses the original locks and groups.
  `garmin/tools/designer_document.py` embeds editable metadata before signing.
  The resource stays outside the watch renderer.
- `shared/scene.ts` owns the TypeScript protocol. `garmin/tools/designer_model.py`
  owns validation, glyph metrics and native layout. Never measure browser text
  or derive exported coordinates from CSS.
- `server/garmin.ts` is the local Vite API. Preserve host/origin validation,
  request bounds, stale-mapping rejection and the compile lock shared by export
  and wireless delivery. `server/bridge.ts` bounds active and queued Python
  workers. Propagate cancellation so abandoned work releases its slot.
- `garmin/tools/designer_export.py` generates only temporary Monkey C projects.
  Keep exact glyph masks, layer order, integer clipping and power behaviour.
  Browser area labels are annotations and must never enter the Garmin output.
- Pass the local signing-key path only to Garmin's compiler. Do not read, copy,
  log or commit key contents. Add no dependencies/permissions without approval.
- `server/garmin-wireless.ts` sends a signed release build through the macOS
  Swift helper in `mac/watch-sender/`. Keep first pairing and repeat sends
  direct from the Mac. Verify the watch identity before sending and retain
  cancellation during connection, compilation and transfer.
- Report transfer acknowledgement, a matching name in the watch-face list and
  activation as distinct observations. Names can repeat across revisions.
  Consult [wireless setup and physical acceptance](docs/wireless-sync.md#physical-acceptance)
  for device-specific evidence and outstanding hardware checks.

## Verification

- Run `npm run build`, `npm run lint` and `npm test` for code changes. The
  test command runs the Node and Python suites. For sender changes, also run
  the separate hardware-free Swift fixtures using the command in
  [macOS CI](.github/workflows/ci.yml).
- Export changes require a native build. `npm run test:workflow` exercises
  the editor in Chrome with the Garmin toolchain, including cross-tab saves,
  draft recovery, toolbar export and compiled-file re-import.
- Native raster comparisons (`npm run test:export`) require an explicit user
  request. Report compilation, pixel comparison and physical-watch behaviour
  separately. Preserve existing user edits and the local `.venv`.
