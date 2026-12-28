# Development notes

Automatrix for WLED is one web page that lives on a WLED controller. You drop in a picture; it reduces
the picture to 16×16, tunes it for the panel and its power budget, suggests matching effects, and saves
the result as a WLED preset. This file is the contract between the parts of the code.

## Scope

- Hardware promised: one 16×16 WS2812B matrix, an ESP32, WLED 16.0 or later. The code reads width and
  height from the device and does not hard-code 16, but nothing else is tested.
- The page only calls WLED's existing HTTP/WebSocket (and serial) interfaces. It never changes firmware.
- All computation happens in the browser. Nothing is computed on the device and no intermediate files
  are written to it. What a run leaves on the device is the result: one GIF and its preset(s).
- Manual tools are WLED's job. The page links to the stock UI (`/`), PixelForge (`/pixelforge.htm`),
  the palette editor (`/cpal.htm`) and the file editor (`/edit`) instead of re-implementing them.
  The Monitor view is the exception that was asked for: one page that says how the device is doing.
- Rules first. No model, no cloud, no account, no external requests of any kind.

## Layout

```
src/index.html          page shell with the /*CSS*/ and /*JS*/ placeholders
src/style.css           Flat 2.0 styles, light and dark
src/site.css            styles that only the hosted ("site") build adds: its first screen, the sample mode
src/js/NN-name.js       modules, concatenated in file-name order into one <script>
src/js/NN-name.x.js     modules that are only part of the hosted ("site") build
src/party/              the Party page: entry.html, index.html, style.css and js/NN-name.js (see "The Party page")
tools/build.py          build core + site pages, check the storage budget, deploy
tools/jsrun.py          headless-browser runner: unit tests, screenshots, eval
tools/mock_wled.py      a fake WLED device for development and end-to-end tests
tools/make_fixture.py   turns a device backup into the sanitised fixture the mock starts from
tools/devcheck.py       checks a real device against the facts this page relies on (read-only by default)
tools/fingerprint.py    measures effect fingerprints on a real device (developer tool)
tools/make_fxlist.py    regenerates src/js/45-fxlist.x.js from a device
tools/make_test_images.py   regenerates tests/images/
tools/backup.py, restore.py   whole-device backup and restore from the command line
tools/check_privacy.py  scans the files git would commit for addresses, names and non-English text
tools/check_i18n.py     lists t() strings without a Chinese entry and unused entries
tests/unit/*.test.js    unit tests (run in headless Chrome/Edge)
tests/test_mock.py      the mock against the measured device facts
tests/test_devcheck.py  devcheck against the mock
tests/e2e_lib.py        helpers for end-to-end tests: mock + built page + headless browser
tests/test_e2e.py       end-to-end flows on the mock, and of the hosted page on a fake USB port
tests/test_party.py     end-to-end flows of the Party page on the mock, with one and with two browsers
tests/fake_serial.js    that fake port: a WLED device behind the Web Serial interface, with presets
tests/fixtures/         sanitised device data
tests/images/           generated test pictures (see tools/make_test_images.py)
data/fingerprints.json  raw effect measurements from tools/fingerprint.py (44-fp.js is generated from it)
tests/out/              test output to look at (not committed)
docs/                   documentation
```

Modules and who they belong to:

| File | Global | Purpose |
| --- | --- | --- |
| `00-util.js` | `$ $$ el sleep clamp store throttle toast dialog ask confirmBox download stamp hexRgb rgbHex` | DOM and small helpers |
| `05-i18n.js` | `t`, `I18N` | English source strings, Chinese dictionary |
| `10-gif.js` | `GIF` | GIF encoder/decoder |
| `20-link.js` | `api`, `HttpLink` | connection layer, Wi-Fi implementation |
| `21-serial.x.js` | `SerialLink` | USB connection through Web Serial (site build only) |
| `30-device.js` | `Dev`, `Prefs` | device model: state, presets, files, storage, config, trial, save |
| `35-power.js` | `Power` | the firmware's current estimate, reproduced |
| `40-analyze.js` | `Analyze` | picture analysis: subject, background, colours |
| `41-reduce.js` | `Reduce` | stage 1: crop and reduce to W×H in five styles |
| `42-tune.js` | `Tune` | stage 2: tone, background and brightness for panel and budget |
| `43-motion.js` | `Motion` | stage 3: effect filter, scoring, tiers, recipes, preset segments |
| `44-fp.js` | `FP` | generated effect fingerprints |
| `45-fxlist.x.js` | `FXLIST` | bundled effect list for links that cannot read it (site build only) |
| `46-check.js` | `Check` | read-back: measures what a try-out really showed |
| `47-cal.js` | `Cal` | calibration with a photo of the panel: test picture, reading the photo (experimental) |
| `50-…` to `59-…` | `UI` | the interface |
| `58-site.x.js` | `UI.land`, `UI.more`, `UI.seek` | what only the hosted page shows: its first screen, the sample mode, what its connection cannot do, presets by number over USB (site build only) |
| `90-main.js` | – | start-up |

## Commands

```
python tools/build.py --sizes            build; prints per-file sizes; fails when core is over 10 blocks
python tools/jsrun.py unit [name]        run unit tests
                                         (what a page downloads during any browser test goes to tests/out/downloads,
                                         or to the folder AUTOMATRIX_DOWNLOADS names, not to your Downloads folder)
python tools/jsrun.py shot URL out.png   screenshot (--size WxH --dark --mobile --full --eval "js")
python tools/build.py --serve            build, then serve the hosted page at http://localhost:8765/ (for Web Serial)
python tools/mock_wled.py --port 8137    fake device; serves the built page at /automatrix.htm
python tests/test_mock.py                mock self-test
python tests/test_e2e.py                 end-to-end flows on the mock
python tests/test_party.py [name…]       end-to-end flows of the Party page on the mock
python tools/build.py --deploy --party --host <device>   upload the pages, the complete Party page too
python tools/devcheck.py --host <device>          read-only check of a real device
python tools/devcheck.py --host <device> --write  also a save/verify/delete round trip (cleans up)
python tools/check_privacy.py            must report nothing before a commit
python tools/check_i18n.py               translation coverage (--src src/party for the Party page)
```

There is no Node.js. Python 3.10 with `requests`, `websocket-client`, `aiohttp`, `Pillow`, `numpy`.

## Conventions

1. **One global per module.** Files share a single global scope. A module defines exactly the globals
   listed above, written as `const Name = (() => { ... return {...}; })();`. Everything else is private.
2. **Comments are full-line only** (`// ...`). No trailing comments, no JSDoc blocks inside expressions.
   The build deletes comment lines, indentation and the spaces between tokens that separate nothing
   (`a = b + 1` becomes `a=b+1`). Line breaks, names, strings, templates and regular expressions stay
   as written, and the build stops if the code does not read back as the same tokens. Two things the
   squeeze step does not understand, so do not write them: a regular expression directly after `)`,
   `]` or `}`, and a string inside `${ }` of a template. Do not write multi-line template literals
   whose whitespace matters. Never write the character sequence `</script` in JS.
3. **Every source file starts with**
   `// SPDX-License-Identifier: Apache-2.0` and `// Copyright The Automatrix Authors`.
4. **English first.** Code, comments, docs and commit messages are English. User-visible text is an
   English string passed through `t()`: `t('Saved preset {0}', id)`. Chinese lives in a dictionary keyed
   by the English string. A module adds its own entries with `I18N.add({ 'English text': 'translation' })` at the
   bottom of its file. The call is a statement of its own: it starts a line with `I18N.add({` and ends
   with a line `});`, because the core build moves these statements into a file of their own (see
   05-i18n.js below). A missing entry falls back to English. Effect and palette names are never
   translated. Plain wording: verbs like Crop, Save preset. No "magic", no "AI-powered", no emoji.
5. **No third-party code, no WLED code.** WLED is EUPL-1.2; this project is Apache-2.0. Talk to WLED
   only through its interfaces. Do not paste firmware source, UI source or its metadata strings.
6. **No private data.** No IP addresses, MAC addresses, host names, user names or absolute paths in any
   committed file. Scripts take the device address from `--host` or `AUTOMATRIX_HOST`. Docs write
   `<device>` for the address and `wled-<xxxxxx>.local` for the name WLED gives a controller. `backup/` and `report/` are private and git-ignored; never copy from them into
   committed files except derived, sanitised facts.
7. **Size is a feature.** The core page must stay within 10 blocks = 40,960 bytes gzip. Write compact
   code: short private names, shared helpers, no dead code, no defensive branches for cases that cannot
   happen. The Chinese texts are not part of that page: they are a second file on the device, 2 blocks.
   `build.py --sizes` prints every module "gzip alone"; the sum is what counts.
8. **Pure modules stay pure.** `Power`, `Analyze`, `Reduce`, `Tune`, `Motion` take and return plain
   data (typed arrays, objects). No DOM, no network, no `Dev`. They may use `clamp` and `I18N.add`.
9. **The real device belongs to one task at a time.** Opening the serial port can reboot it, and
   concurrent HTTP load disturbs measurements. Unless you were told that you own the device, use the mock.

## Data types

```
Img   = { w, h, d }            d: Uint8ClampedArray, RGBA, row-major. Alpha 0 means "no picture here".
Px    = Uint8ClampedArray      W*H*4 RGBA at matrix size (16×16), alpha always 255, row-major (x right, y down)
ctx   = {                      from Dev.ctx(); everything the pure stages need to know about the device
  W: 16, H: 16, n: 256,
  panel: 'grid' | 'soft',      which front plate is mounted: grid keeps every pixel crisp, soft diffuses
  power: 'usbc' | 'battery' | 'pc',
  limit: 850,                  firmware current limit in mA (0 = limiter off)
  ledma: 55, gamma: 2.2,       mA per LED at full white; colour gamma (1 = off)
  base: 376,                   mA drawn with all LEDs black (see below)
  budget: 474,                 limit - base; Infinity when limit is 0
}
```

## Facts measured on the reference device (WLED 16.0.1, ESP32, 16×16)

- **Current estimate.** `info.leds.pwr` = `base + (bri/255) × (ledma/765) × Σ(G[r]+G[g]+G[b])` over all
  pixels, where `G[v] = round(255 × (v/255)^gamma)` and `base = 120 + n` (120 mA for the ESP32 plus 1 mA
  standby per LED; 376 mA for 256 LEDs). Checked against nine frames to within 4 mA. When the estimate
  would exceed `limit`, the firmware scales the whole frame down for that frame and reports `pwr = limit`.
  With the usual 850 mA limit the LED budget is only 474 mA: about 8.6 pixels of full white. Most
  pictures therefore need a global brightness well below 255. Choosing that brightness ourselves (and
  blacking out the background first) beats letting the limiter pump the brightness frame by frame.
- **Live view** (`{"lv":true}` on the WebSocket): binary frames `'L', 2, w, h, r,g,b…`, row-major in
  matrix coordinates, about 14 per second. The colours are the logical colours: **not** scaled by
  global brightness and **not** gamma-corrected. A pixel set to (128,128,128) reads back (128,128,128).
- **Pixel writes.** `{"seg":{"id":S,"i":[start,"RRGGBB",…]}}` sets pixels of a segment in the same
  row-major order and freezes the segment. At most 128 colours per request.
- **Layers.** Two segments covering the whole matrix overlap; the higher id is drawn on top using its
  blend mode `bm`. Existing presets on the device use segment 0 = Image effect, segment 1 = effect.
- **Config writes have side effects.** A partial `POST /json/cfg` resets `hw.led.fps` to 42. Use
  `Dev.guardedCfg()`, which echoes the siblings, re-reads the config and reverts anything else that moved.
- **Storage.** `info.fs.u` and `.t` are in units of 1000 bytes. The file system has 240 blocks of 4096
  bytes. A file of 512 bytes or less does not take a block; larger files take whole blocks.
- **Overwriting a picture that is on screen** succeeds, but the Image effect keeps playing the copy it
  has loaded. Naming the same file again does nothing; the new picture appears once the effect starts
  again. `Dev.save` and `Dev.restore` therefore switch the effect off first and apply the preset afterwards.
- **A picture that is on screen cannot be deleted.** `/edit?func=delete` answers HTTP 500 "Delete
  failed" while an Image effect plays the file, and deletes it once the effect is off. `Dev.drop(names)`
  asks the device what it shows, switches those layers off and then deletes; `Dev.remove` uses it.
- **Asking for the active preset again does nothing**, so a changed preset is only shown after something
  else was shown in between.
- **Layers and blend modes** (two full-matrix segments): the higher segment id is on top and its `bm`
  decides the mix. `bm` 0 replaces (black on top is opaque), 6 multiplies, 16 shows the top pixel wherever
  it is not exactly black, even (1,1,1), and the bottom elsewhere. `seg.bri` is the opacity of the top
  layer: out = bottom + (mix − bottom) × (bri/255)^(1/2.2). The Image effect and a frozen pixel layer
  give identical pixels. `bm` 12 is hard light with the top layer as the light, channel by channel:
  top < 128 ? 2 × bottom × top / 255 : 255 − 2 × (255 − bottom) × (255 − top) / 255. A black top pixel
  gives black, a white one white, 128 leaves the bottom as it is; where the bottom is black the top
  shows as max(0, 2 × top − 255).
- **Effects driven by sound move without a microphone.** With no audio input set up, the firmware
  feeds them simulated sound (segment option `si`, 0 by default). Of the 37 such effects, 36 animate
  that way and one stays dark. They are measured and recommended like any other effect.
- **The live view is the read-back channel.** A picture with an effect over or behind it reads back as
  the mixed result, which is what `Check` measures. Five pictures with about fifteen recipes each gave:
  every recipe of the relevant tier at `like` ≥ 0.78 and `kept` ≥ 0.41; the recipes that visibly buried
  the picture at `like` ≤ 0.46 or `kept` ≤ 0.32. The thresholds 0.5 and 0.35 sit between.
- **Long JSON answers are sometimes cut short.** About one request in four for `/json/fxdata` (9.2 KB)
  came back with HTTP 200 and only the first 5.5 or 8.3 KB; `/json`, `/json/cfg` and `presets.json`
  (5.6 KB at most) never did in fifteen requests each. `api.json` asks again when an answer cannot be
  read. The mock does the same on request: `{"fail_next": {"path": "/json/fxdata", "cut": true}}`.
- **Pixel writes through the WebSocket** (what the Party page does). One message is on the LEDs about
  30 ms later. Messages 10 ms apart are all applied, also in groups of five every 60 ms; 120 messages
  without a pause were all dropped. The device answers only some messages (`{"success":true}`; none
  above about 50 messages a second or while a state report is due), so an answer cannot be used to pace
  the sender, and a message it cannot read is dropped with `{"error":9}`. Two to six connections that
  each send a message every 30 ms were all served, with at least 88 KB of heap left. Writing the same
  layers again does not clear a frozen pixel layer. Over USB, pixel messages 10 ms apart are applied too.
  Even so about one message in a thousand of a fast scribble (some 90 messages in a second) never
  showed on the LEDs, with no error from the device: a sender has to repeat what matters.
- **A plain file wins over its gzipped twin.** With `party.htm` and `party.htm.gz` both on the device,
  `/party.htm` is the plain file. A file of 483 bytes did not change `info.fs.u`.
- **An effect over a picture** (a third segment with `bm` 16) hides every picture pixel it lights with
  anything but exact black, so most effects hide a drawing for good or hardly touch it. Of the fifty 2D
  effects that do not follow sound, six let every pixel of a 32-LED drawing show between one and nine
  tenths of the time and change it several times a second: Lissajous, PS Attractor, DNA Spiral,
  PS Impact, Drift Rose and Game Of Life.
- **Presets.** `presets.json` is rewritten as a whole. Maximum id 250. The Image effect shows a GIF
  whose file name is the segment name `n`. Look effects up by name (`Dev.fxId('Image')`), never by number.

## Module contracts

### 00-util.js
`$(sel, root)`, `$$(sel, root)`, `el(tag, attrs, ...kids)` (attrs: `class`, `html`, `style`, `onX`,
properties, attributes), `sleep(ms)`, `clamp(v, lo, hi)`, `store.get(key, default)` /
`store.set(key, value)` (localStorage, prefix `am.`), `throttle(fn, ms)`, `stamp()` (YYYYMMDD-HHMMSS),
`download(blob, name)`, `hexRgb('#rrggbb') → [r,g,b]`, `rgbHex(d, i) → 'rrggbb'` (pixel i of an RGBA array),
`toast(text, kind)` (kind `''|'ok'|'bad'`; needs `<div id="toasts">`),
`dialog(title, bodyNode, {ok, cancel, danger}) → Promise<bool>` (needs `<dialog id="dlg">`),
`ask(title, fields, opt) → Promise<object|null>` (fields: `{key, label, type, value, min, max, options, hint}`;
type `note` shows text, `checkbox`, `select`, `number`, `text`), `confirmBox(title, text, opt) → Promise<bool>`.

### 05-i18n.js
`t(s, ...args)` translates the English string `s` and fills `{0}`, `{1}`…
`I18N.lang` is `'en'` or `'zh'` (first visit: follows `navigator.language`; then `store` key `lang`).
`I18N.add(dict)` adds Chinese entries. `I18N.set(lang)` stores the choice and reloads the page.

Where the dictionary lives depends on the build. The hosted page carries it inside. The core build
takes every `I18N.add({ … });` statement out of the page and writes them to `dist/automatrix-zh.js`,
which is uploaded to the device as `automatrix-zh.js.gz` next to the page. `90-main.js` loads that file
before anything is drawn when the language is Chinese. When the file is not there the page stays
English, `I18N.miss` is set and Settings says which file is missing. `build.py --deploy` uploads both
files; the mock serves the built file from `dist/`.

### 10-gif.js
`GIF.encode({width, height, frames: [{rgba, delay}], loop}) → Uint8Array`,
`GIF.decode(bytes, maxFrames) → {width, height, total, frames: [{rgba, delay}]}`.

### 20-link.js — the connection layer
`api` is the active link (a `let`, assigned at start-up). Everything above talks to `api` and to `Dev`
only, never to `fetch`/`WebSocket`/`navigator.serial` directly. A link is an object:

```
kind      'http' | 'serial'
host      text shown to the user
caps      { files, lists, cfg, gif }   what this link can do (see below)
seen      time (ms) of the last successful exchange
json(path) → Promise<any>          GET and parse; paths are WLED's: '/json', '/json/cfg', '/presets.json', '/edit?list=/' …
blob(path) → Promise<Blob>         GET a file
post(obj)  → Promise               change state (same body as POST /json/state); resolves when applied.
                                   Do not rely on the resolved value; read Dev.state after the next 'si' event.
send(obj)                          fire-and-forget state change for sliders
last(obj)                          optional: one state change that still goes out while the page closes (no queue, no retry)
cfg(obj)   → Promise               POST /json/cfg
upload(name, blob) → Promise       write a file
del(name)  → Promise               delete a file
open({ si(json), live(frame) })    start pushing: si gets {state, info} objects, live gets {w, h, d: Uint8Array RGB}
close()
```

`caps.files`: upload/del/blob work. `caps.lists`: effect, palette and preset lists can be read.
`caps.cfg`: config can be read and written. `caps.gif`: the Image effect can be fed (needs files).
`HttpLink(host)` has all four. `SerialLink` has none of them: it can change state, push and read frames
and save presets that carry their pixels. The UI hides what the current link cannot do.

### 35-power.js
```
Power.lut(gamma) → Uint8Array(256)                 the G table above (cached)
Power.led(px, ctx) → mA                            LED part at bri 255 for one Px (may be fractional)
Power.mA(px, bri, ctx) → mA                        full estimate: ctx.base + bri/255 × led
Power.fit(led, ctx, margin = 0.92) → bri 1..255    highest brightness whose estimate stays ≤ limit × margin; 255 when unlimited
```

### 30-device.js
```
Dev.info, Dev.state, Dev.cfg, Dev.presets, Dev.files   latest copies (files: [{name, size}])
Dev.effects, Dev.fxdata, Dev.palettes                   lists from the device (or FXLIST when the link cannot read them)
Dev.live                                                {w, h, d, t, fps} last live frame
Dev.online                                              bool
Dev.on(event, fn)        events: 'si' (state or info changed), 'live', 'presets', 'files', 'conn'
Dev.init() → Promise     load everything through `api`, start pushing. Rejects when the device cannot be reached.
Dev.W(), Dev.H()         matrix size
Dev.fxId(name) → id      effect id by exact name, -1 when missing
Dev.ctx() → ctx          see Data types
Dev.check() → [{id, ok, text}]   start-up checks: 'fw' (WLED ≥ 16), 'matrix' (2D set up), 'size' (16×16),
                                 'image' (Image effect present), 'limit' (current limiter on), 'space' (free blocks)
Dev.guardedCfg(patch) → Promise<{ok, stray: [paths]}>     config write with the side-effect guard
Dev.limitFor(power) → mA         suggested limit for a power source key: 'usbc1' 'usbc2' 'usbc3' 'pc' ('battery' → null)

Dev.list() → [{id, name, img, pl, thumb, p}]   presets, sorted by id (img: GIF file name or null; pl: is a playlist)
Dev.nextId() → id
Dev.loadPresets(), Dev.loadFiles() → Promise   re-read from the device (also happen on their own when the device reports a change)
Dev.apply(id) → Promise
Dev.makePlaylist(ids, sec, name) → Promise<id> write a playlist preset over existing presets and start it
Dev.writePresets(mutate, why) → Promise        read latest → snapshot → mutate(obj) → upload → reload
Dev.snaps() → [{t, why, n, json}]              snapshots kept in the browser (newest first, max 12)
Dev.rollback(snap) → Promise
Dev.remove(id, withImage) → Promise            delete a preset, optionally its GIF when nothing else uses it
Dev.drop(names) → Promise                      delete files; a picture that is on screen is taken off the panel first
Dev.usage() → {used, total, free}              blocks
Dev.blocksOf(bytes) → n
Dev.orphans() → [{name, size}]                 images no preset refers to
Dev.thumb(name) → Promise<objectURL>
Dev.backup() → Promise<count>                  download a bundle of every file on the device
Dev.restore(file) → Promise<bool>              restore pictures and presets from a bundle or a presets.json (asks what to
                                               restore; false when cancelled; throws on a file it does not recognise)

Dev.pattern() → Px                             orientation test picture: red top-left, green top-right, blue bottom-left,
                                               white bottom-right, an "F" in the middle
Dev.push(px, segId) → Promise                  write a Px into a segment (freezes it)
Dev.safeName(text) → 'file_base'               a device-safe file name without extension (add '.gif')
Dev.trial.start() → Promise                    remember what the panel shows now. For up to 4 s after a stop, while the
                                               device still reports the try-out itself, the earlier memory is kept.
Dev.trial.show(px, segs, img, bri) → Promise   apply segs (from Motion.segs with file = null), push px into segs[img]
Dev.trial.stop(now) → Promise                  put back what was showing. now = true: the page is closing, send
                                               everything at once through api.last without waiting.
Dev.trial.on                                   bool
Dev.grab(ms) → Promise<[{d, t}]>               record live frames for ms (d: Uint8Array RGB)
Dev.save({file, gif, presets, playlist, into}) → Promise<{ids, pl}>
        file: 'name.gif'; gif: Uint8Array; presets: [preset objects with n]; playlist: null | {name, sec};
        into: optional existing preset id that the first preset overwrites ("Replace picture").
        Uploads, verifies the upload byte for byte, writes the presets (new ids after the highest), verifies
        them, shows the result (the playlist when there is one). Throws an Error with a translated message.
Dev.verify() → Promise<{pwr, limit, pegged}>   after ~1.5 s: is the current estimate pegged at the limit?

Prefs.get(key) / Prefs.set(key, value)         'panel' ('grid'|'soft'), 'power' ('usbc1'|'usbc2'|'usbc3'|'battery'|'pc':
                                               a 1 A, 2 A or 3 A USB-C supply, a battery, a computer's USB port),
                                               'setup' (bool). ctx.power is the coarse form: 'usbc'|'battery'|'pc'.
```

### 40-analyze.js and 41-reduce.js — stage 1
The UI hands over a work image: the source scaled so that its longer side is at most 256 pixels
(smaller sources are passed as they are). Transparent pixels (alpha < 128) count as background.

```
Analyze.image(img) → feat = {
  bg: [r, g, b],             estimated background colour
  bgFlat: 0..1,              how uniform the background is (1 = one flat colour)
  mask: Uint8Array(w*h),     1 where the pixel belongs to the subject
  box: {x, y, w, h},         bounding box of the subject, in img pixels
  area: 0..1,                share of the picture covered by the subject
  found: bool,               false when there is no clear subject
  colors: [[r, g, b, share], …]   3 to 5 dominant colours, most common first (of the subject when found)
  mean: 0..255,              mean luma
  kind: 'pixel' | 'flat' | 'photo'   existing pixel art / flat graphic with few colours / photograph
}

Reduce.STYLES = ['faithful', 'pixel', 'poster', 'silhouette', 'blocks']
Reduce.crop(img, feat, ctx) → {x, y, s}      default square crop (top-left corner and side, img pixels; may reach outside the picture)
Reduce.run(img, feat, ctx, crop) → {
  crop,
  out: { faithful: {d, m, mixed, sep}, pixel: {…}, poster: {…}, silhouette: {…}, blocks: {…} },
  order: [style, …],                         best first, for this picture and ctx.panel
  note: '' | 'nosubject' | 'lowsep'          why the first style is first; the UI turns this into a sentence
}
      d: Px.  m: Uint8Array(W*H), 1 = subject pixel.
      mixed: 0..1 share of cells whose source pixels disagree (higher = blurrier).
      sep: 0..1 how well subject and background stay apart after reduction.
Reduce.one(img, feat, ctx, crop, style) → {d, m, mixed, sep}
Reduce.frames(imgs, feat, ctx, crop, style) → [Px, …]     one style on every frame of an animation, consistent colours
```

The five styles: **faithful** (area average, light sharpening), **pixel** (merge to about 8 colours,
each cell takes its majority colour), **poster** (edge-preserving smoothing, 4–6 colours, more
saturation, then reduce), **silhouette** (subject outline in one or two colours on black),
**blocks** (no attempt at recognisability: 3–5 dominant colours as large areas or a gradient).
A flat background becomes black. On the soft panel `blocks` is first. On the grid panel it is the
fallback when the subject cannot be found, and `note` says so.

### 42-tune.js — stage 2
Works on lists of frames so that stills and animations take the same path (a still is a list of one).

```
Tune.run(list, ctx, m) → [cand, cand, cand]      ids 'std', 'hi', 'eco' in that order
      list: [Px, …] from stage 1.  m: subject mask or null.
      cand = { id, out: [Px, …], p: {bri, con, sat, cut}, bri, mA, lit }
        p: the slider positions that produce `out` (bri/con/sat -100..100, cut 0..120)
        bri: global brightness 1..255 to store in the preset.  mA: estimate at that brightness (worst frame).
        lit: lit pixels in the first frame.
Tune.apply(list, p, m) → [Px, …]                 the same transform; called when the user moves a slider
Tune.fit(list, ctx, want) → {bri, mA}            highest global brightness ≤ want that keeps every frame under the limit
Tune.want(ctx, id) → bri                         the brightness a candidate aims for (by panel and power source)
```

Notes: the mask is ignored for animations (one mask cannot follow a moving subject). `mA` is
fractional; round it for display. A pixel's "level" is its strongest channel, because that is what
lights the LED: saturated blue has low luma but is bright. Brightness and contrast ±100 is ×4 / ÷4 on
the level and keeps hue; saturation keeps the strongest channel. `apply` must get the mask `run` got.

Rules: near-black noise is cut to black at the foot of the dark cluster of the level histogram; contrast is stretched to
use the full range; saturation gets a modest lift; when the picture does not fit the budget the
background goes first, then global brightness. `hi` pushes contrast and cut harder. `eco` is darker
with fewer lit pixels, for battery use. The soft panel aims lower than the grid panel.

### 43-motion.js and 44-fp.js — stage 3
```
FP = { 'Effect name': [12 bytes], … }            two parameter sets × six measurements (brightness, lit share,
                                                 change rate, blob size, palette obedience, current), measured on a
                                                 real panel by tools/fingerprint.py. Lit share, rate and current are
                                                 stored as square roots. Set 0 is the effect's defaults; set 1 is
                                                 slower and less intense.
Motion.features(list, ctx) → f = { black, lit, mean, colors: [[r,g,b], …], animated, full, led }
      black: share of black pixels. full: the picture fills the frame. led: Power.led of the brightest frame.
Motion.pool(effects, fxdata) → [{id, name, dim, bars}]       hard filter: no reserved slots, no Image / Copy Segment /
                                                             Scrolling Text. dim: '1' | '2' | '12'. An effect that
                                                             is driven by sound is in only when it has a fingerprint,
                                                             that is, when it was seen to move on the firmware's
                                                             simulated sound (36 of the 37 on WLED 16.0.1 do).
Motion.rank(f, ctx, effects, fxdata, palettes) → { relevant: [recipe, …], close: [recipe, …] }
      3 to 6 relevant, at most about a dozen close. "No effect" is always a recipe in `relevant`
      (first for photos, full-frame pictures and animations).
      recipe = { key, fx, name, why: [english, ...args], score, set: 0|1, seg: {…}, led }
        fx: effect id, -1 for none.  why: argument list for t().  seg: fields of the effect layer.
        led: expected extra LED current of the effect layer at bri 255 (mA).
        lay: 'b' the effect plays behind the picture (effect in segment 0, picture on top with bm 16, so it
        shows only where the picture is exactly black), 's' it shades the picture (picture in segment 0,
        effect on top with bm 6 at reduced opacity, which can only darken), or 'w' it washes over the
        picture (picture in segment 0, effect on top with bm 12, hard light: fields of colour recolour
        the picture; the preset has mainseg 1). A wash can raise the current, so its `led` is a cautious
        estimate and it may take the global brightness down. Only still pictures get a wash, and a
        still picture always gets the best one. Caps in `relevant`: 3 behind, 1 shade, 2 washes.
      Effects made for strips only and effects without a fingerprint are never relevant.
Motion.soften(recipe) → recipe | null
      The same recipe in a calmer form, for the second round after a read-back (see 46-check.js): the
      effect layer at half its `seg.bri`, which is half the light for a layer behind the picture and
      about 0.73 of the opacity for a layer on top. Same `key`. Null for "No effect" and when the layer
      is already below 16.
Motion.segs(recipe, file, ctx) → { seg: [segment, …], img: index }     img is 1 for 'behind' recipes
      Complete segment list for /json/state or a preset. file = 'name.gif' → the image layer runs the
      Image effect; file = null → the image layer is a plain frozen layer that the caller fills with pixels.
Motion.preset(recipe, file, name, bri, ctx, maxseg) → preset object
Motion.bri(recipe, led, bri, ctx) → bri          global brightness for picture + effect together
```

### 46-check.js — reading back
```
Check.run(frames, px, bri, ctx) → null | { like, kept, lit, led, mA, fit, bad }
```
`frames` are the pictures the live view sent while a recipe played, `px` is the picture that was pushed,
`bri` the brightness the recipe would be saved with. The live view carries the colours after the layers
are mixed and before the global brightness, so a picture without an effect reads back as itself and the
numbers only say something once an effect plays. `like` (0..1) is the correlation between the light of
the picture and the light of each frame, averaged: how well the pattern of light and dark is still
there. `kept` (0..1) is how much of the light of the picture's own lit pixels is left. `lit` is the
share of lit LEDs. `led` is `Power.led` of the brightest frame, `mA` the estimate for it at `bri`, and
`fit` the highest brightness that keeps it under limit × 0.92. `bad` is `'like'` below `Check.LIKE`,
`'kept'` below `Check.KEPT`, otherwise empty.

How the Create view uses it: after a recipe's try-out is recorded, it is measured. A recipe that comes
out `bad` is replaced by `Motion.soften(recipe)` and tried once more; the calmer form keeps the place
and the key of the first. The measurement of the second round stands, good or bad, and is shown under
the recipes for the chosen one. A recipe is saved with `min(Motion.bri(…), fit)`, so each preset of a
playlist gets the brightness its own recording fits. In a batch every picture is tried with its first
recipe and measured before it is saved.

What the user reads of it stands next to the Save button and starts with the verdict in plain words
(the picture stays clear, the effect was toned down, the effect still covers or darkens the picture),
followed by the figures and where they come from: the frames the panel sent back. A recipe that was
played without a frame coming back (another page has the live view) says that it was not measured.

### 50-… UI and 90-main.js
See "Interface" below. Flows that are easy to miss when reading the code:

- **The hosted page** (`58-site.x.js`, `src/site.css`). The core modules call two hooks that only exist
  in the site build. `UI.land(msg, connect)` is the first screen, in the place of the core page's
  question for an address: what the page is for, a picture next to what the panel makes of it (drawn
  and reduced in the page, so no picture file is carried), and the ways to use it with what each can
  do, the page on the device first. It links to the repository (the README's `Quick start` and `Ways
  to connect`, the latest release) and to the Party page. `UI.more()` runs once the interface is up.
  It puts a line above the views that says what the connection cannot do (USB, https without a
  socket, or no panel at all), with a way back to the first screen, adds the link to Party to the
  top bar, and over USB adds `Preset by number` to the side panel. A core page has neither hook and
  pays two short tests for them.
- **The sample mode** (`Demo` in `58-site.x.js`). `Try it with this sample` connects a stand-in link:
  it answers the requests of start-up from the bundled effect list, plays nothing and keeps nothing.
  The steps work on it as on a panel. What would claim a panel is taken out: the side panel, Monitor,
  the try-out and its read-back (`Dev.grab` gives no frames), and the preset number. Save goes through
  `link.savePixels`, which here hands the 16×16 picture to the browser as a GIF and returns the
  sentence that says so; Create shows a string that `savePixels` returns in the place of its own
  message. The stand-in answers the set-up questions for nobody: the flag that they were asked is
  put back after start-up.
- **Over USB a number that holds a preset is not replaced unasked.** The list cannot be read, so the
  site wraps `link.savePixels`: it asks for the preset by its number first (which shows it, when
  there is one) and saves over it only after the user said so.
- **A batch** (`batch` in `55-create.js`). Several pictures at once do not pass through the steps on
  the screen: the steps are hidden, and a box shows which picture is being worked on, a bar, and a
  card for each picture with the preset it became or the reason it did not. Each picture is loaded,
  tried with its first recipe, measured and saved. Whether it was saved is read from the device, not
  from the answer to the request: the preset list is loaded again and the new number is the
  picture's, so a save whose answer was lost still counts and one that failed half-way does not. The
  playlist is made of the presets that exist and is found again by its name, so going on after a
  stop or a failure (`Go on with the rest`) rewrites the same playlist instead of making a second
  one. A device that stopped answering ends the batch; `Cancel` ends it after the current step.
- **Calibrate with a photo** (`47-cal.js`, `57-cal.js`, experimental). Settings shows `Cal.pattern`
  on the panel (four coloured corner markers, twelve single grey dots, a dark middle; about 215 mA of
  LED current at full brightness) and asks for a photo of it. `Cal.read(img, W, H)` finds the markers
  by colour, maps the LED grid onto the photo and measures `blur` (light halfway to the neighbouring
  LED relative to the LED itself) and `amb` (the dark level relative to a lit LED), plus `turn` when
  the markers are not where they should be. The result is stored as Prefs `cal` and only changes how
  the previews are painted (`Cal.look` gives the painter its glow and floor); it does not feed Tune or
  Motion. Choosing another front plate drops it. The reading was developed on synthetic photos only:
  no photo from a real phone has been through it.
- **A folder or many pictures at once.** A dropped folder (or `Choose a folder`) gives the pictures in
  it, sub-folders included, in the order of their names; at most 50 are taken. Each one runs through
  the three steps with the defaults, is tried on the panel with its first recipe, measured, and saved.
  At the end the presets are joined in a playlist.

- **A picture that is already on the device** (for example one drawn in PixelForge) is listed on the
  Presets view under "Pictures without a preset". "Make a preset" loads it into the three steps; saving
  writes the tuned picture back under the same file name and creates a new preset for it.
- **The second round after saving.** `Dev.verify()` reads the device's own current estimate. When it is
  pegged at the limit (single preset, not a playlist), the Create view steps the brightness down on the
  panel until the limiter lets go and stores that brightness in the preset.

### The Party page

`src/party/` is a second page that shares the lower layers with the main one. `build.py` makes it from
the modules of `src/js` that `PARTY_COMMON` names (util, i18n, GIF, link, device, power, the Chinese
texts of those, Analyze, Reduce, Tune, Motion, FP) followed by `src/party/js/*.js`, and writes it four
times: `dist/party.htm(.gz)`, the complete page for the device (budget `PARTY_BLOCKS` = 14 blocks, now
14); `dist/site/party-<VERSION>.js`, the same as one script for the hosted site; `dist/online/party.htm`,
the entry page for the device, which loads that script and names its SHA-384 hash (at most 512 bytes,
so it takes no block); and `dist/site/party.html`, the hosted page, which adds the USB link. Because
the entry page of a release pins the script by hash, a released script must stay as it is: the workflow
keeps the scripts of all releases on the hosted site and refuses a release whose script is not there.
User documentation: [PARTY.md](PARTY.md).

| File | Global | Purpose |
| --- | --- | --- |
| `60-board.js` | `Board` | the drawing: strokes, cells, undo, replay, coarse blocks for the reveal; pure |
| `61-rules.js` | `Rules` | what the panel shows of a drawing under a rule card; pure |
| `62-words.js` | `Words` | word lists by level, effect hints for light charades, the seeded series for a passcode; pure |
| `63-qr.js` | `QR` | QR code for a short text: byte mode, level L, versions 1 to 5; pure |
| `64-stage.js` | `Stage` | the panel during a party: layers, pixel writes, brightness, give-back, shared panel |
| `66-party.js` | `Party` | the page: board, modes, rule state, the one button, timer, score |
| `67-light.js` | adds to `Party` | light charades |
| `68-extras.js` | adds to `Party` | Options, drawings of tonight, photos and emoji to guess |
| `69-phones.js` | adds to `Party` | several phones: the invitation, halves, passcode |
| `80-zh.js` | – | Chinese texts |
| `90-main.js` | – | start-up: style, frame, the way to the device |

What is easy to miss when reading the code:

- **Next can be taken back.** `next()` keeps the game as it was (`last`: the whole of `Party.game` as
  text, and whether the drawing went to the drawings of tonight) until the next stroke, a change in
  Options or a set of pictures to guess. `Undo` between two drawings puts it back: board, panel, word,
  score, and the drawing leaves the list again. Not for light charades and pictures to guess.
- **The word is covered** (`hid`) from `Next` on and whenever Options, the drawings or the phones
  dialog open, until it is tapped. A tap on a covered word shows it; a tap on a shown word changes it.
- **An invitation carries the role.** The address in the QR code ends in `?s=<half>&c=<passcode>`
  once the host has chosen how the panel is shared. `Party.start` takes both from the address, once,
  and removes them from it, so that loading the page again does not reset the place in the words.
- **Stage owns the panel.** `Stage.enter()` remembers what the panel shows (`party.keep` in the
  browser's storage, so that a reloaded page can still give it back), sets up segment 0 (effect or
  plain colour behind), segment 1 (the picture, frozen, `bm` 16) and, when asked, segment 2 (an effect
  over the picture), and removes the other segments. `Stage.leave()` applies the remembered preset or
  state again. Nothing is written to the device's storage.
- **The picture is true in the page.** `Stage.paint(px)` sets what should show; a loop sends the
  difference to what was sent before, as pixel lists of at most 60 colours, one round every 30 ms with
  10 ms between messages. Nothing is read back and no answer is waited for. 0.4 s after the panel
  came to rest the layers, the brightness and the whole picture are sent once more, and again 1.6 s
  later, which makes up for anything the device dropped. A new socket or a restart of the device (its
  uptime went back) sends everything again too.
- **Brightness.** `Power.fit` for the picture and the layers around it, with 8 % to spare, and never
  above what 80 LEDs in one colour would get (`Stage.cap`); within one drawing it only goes down. A
  shared panel has the one fixed value for 128 LEDs in one colour, which every phone works out alike.
- **A shared panel.** Phones do not talk to each other. A guest (`Stage.guest`: another page set the
  panel up) writes only its own pixels and never clears those of others; a half is cleared with black
  pixels, the whole panel only by the page that began.
- **Light charades and heavy interference** let the firmware play an effect at a brightness that fits
  the current limit by the effect's fingerprint (`FP[name][5]`, times 1.7 for brighter colours). On the
  device that came out at about twice the firmware's own estimate, which is the safe side.
- **Rule cards** change what `view()` hands to the stage, never the drawing: `Rules.lamp`, `recent`
  and `fall` are pure functions of the picture and of when each cell was drawn.

## Interface

Flat 2.0: flat single-colour surfaces, 1 px lines, one accent colour, a single very light shadow under
buttons. No gradients, no blur, no glow, no pill shapes. Radius 4 px everywhere (the slider knob is
round). System font, 14 px body. Light and dark, following `prefers-color-scheme`.

| Token | Light | Dark |
| --- | --- | --- |
| page | `#f4f5f7` | `#17191d` |
| surface (panels, buttons) | `#ffffff` | `#202329` |
| line | `#d5d9e0` | `#353a43` |
| text | `#1f2328` | `#e6e8eb` |
| muted text | `#5f6b7a` | `#9aa3af` |
| accent | `#2a6fdb` | `#6ea8fe` |
| text on accent | `#ffffff` | `#0f1114` |

Selected state: accent outline, not a shadow. The only place that may look like light is the LED
preview: black background and round dots, because that is the content.

Screens:

1. **Top bar**: name `Automatrix`, the tabs `Monitor`, `Create`, `Presets`, connection dot and device
   name, one status line (storage in blocks, current against the limit, connection), links `WLED ↗`
   and `PixelForge ↗`, `Settings`.
2. **Side panel**: live LED preview, power button, brightness slider, what is showing now.
3. **Monitor** (the start view, except right after the first-run questions; `52-monitor.js`): one health line that names the most important problem
   first with a link to the WLED page that fixes it (connection lost, failed start-up checks, low
   memory, the limiter holding the picture, weak Wi-Fi, low refresh rate), otherwise "Running well".
   Eight tiles: refresh rate, current (bar against the limit, what is left for the LEDs, share of the
   recent time the limiter held the picture), Wi-Fi, free memory, uptime, storage in blocks, what is
   on the panel, preview stream; four of them with a sparkline over the last 120 samples. An event
   list (at most 60, newest first) and the device's details. History and events are collected on
   every state update whichever view is open; drawing happens only while the view is visible.
4. **Create**: drop zone (drag a picture or a folder, paste, file dialog, `Choose a folder`; several
   pictures at once start a batch, which has a box of its own in the place of the steps, see "A
   batch" above), then what will be saved, which stays in view while the steps scroll: the picture
   as the panel shows it, preset name and `Save preset`, the choices made (style · candidate ·
   effects), what was read back for the chosen recipe, and the size of the file. Below it
   three steps shown as `1 Reduce`, `2 Tune`, `3 Motion`:
   - *Reduce*: source with a movable/zoomable square crop; five style cards with LED previews, the
     default preselected; a plain sentence when the picture will not be recognisable.
   - *Tune*: three candidate cards (Standard, High contrast, Power saver); sliders Picture brightness,
     Contrast, Saturation, Dark cutoff for fine tuning; `Estimate for this picture: 410 mA of 850 mA`.
     Three figures in milliamperes can be on the screen, and each says what it is: `Now` in the status
     line (what the panel draws at this moment), this estimate, and the peak of a try-out in the
     read-back. The slider in the side panel is `Panel brightness`.
   - *Motion*: recipe cards for the relevant tier, each with one sentence why; they are played on the
     panel one after another and recorded into small animated previews; a collapsed row "N more that
     are close"; tick two or more to make a playlist (seconds per effect, default 30).
   Every stage has a default, so a user can drop a picture and press Save without touching anything
   else. Changing a stage recomputes the later ones.
5. **Presets**: cards with thumbnails, or with what the preset is when it has no picture (the name
   of its effect, a playlist and how many presets it plays); `Show` puts it on the panel and reads
   `Showing now` for the one that is on; deleting names the playlists that use the preset and says
   when the panel starts with it; `Edit` (loads the preset's own
   picture from the device into the steps, starting on the effect the preset has now; saving writes
   the same preset and the same file), `Replace picture` and `Delete`; everything else is a link to
   the stock UI. Pictures on the device without a preset, with `Make a preset`. Snapshots with
   `Roll back`, which names the presets whose picture is no longer on the device afterwards.
6. **Settings** (dialog): language, front plate (Grid / Soft), power source and current limit
   (with `Apply limit`), set-up check with the orientation test picture (folded to one line while
   every check passes), `Calibrate with a photo`,
   backup and restore, `Remove unused pictures`, version and licence.
