<h1 align="center">Automatrix for WLED</h1>

<p align="center">
  <b>Drop in a picture. Get a tuned preset for your 16×16 LED panel.</b>
</p>

<p align="center">
  Made for the <a href="https://makerworld.com/en/models/3502183-matrix-light-panel-for-16x16-led-matrix-aryo-node">Matrix Light Panel for 16x16 LED Matrix (aryo::node)</a> on MakerWorld.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
  <img alt="Requires WLED 16.0 or later" src="https://img.shields.io/badge/requires-WLED%2016.0%2B-orange">
  <img alt="Board: ESP32" src="https://img.shields.io/badge/board-ESP32-green">
</p>

<p align="center">
  <img src="docs/images/demo.gif" alt="Demo: a Christmas tree picture goes through Reduce, Tune and Motion in the browser and is saved as a preset; then the panel shows the saved preset" width="800">
</p>

Getting a picture onto a 16×16 LED panel is easy. Getting it to look good on just 256 LEDs takes a little more work.

I built Automatrix to handle the tedious parts: finding a good crop, balancing colours and brightness, and working out which [WLED](https://github.com/wled/WLED) effects actually suit the picture.

It even tries those effects on your panel and checks the frames WLED sends back. If an effect overwhelms the picture, Automatrix tones it down and tries again.

- **No firmware changes.** Upload a single file to your WLED controller.
- **Power-aware.** Brightness is tuned to fit the current limit you set in WLED.
- **Local by design.** Pictures are processed in your browser, and the originals never leave it.

## Quick start

Already have a 16×16 panel running WLED 16.0 or later?

1. Download `automatrix.htm.gz` from the [latest release](../../releases/latest). Keep it compressed.
2. Upload it at `http://<device>/edit`, WLED's file editor.
3. Open `http://<device>/automatrix.htm`.

That's it. The first time, Automatrix asks three quick questions about your panel and then opens **Create**: drop in a picture and save your first preset. If something in WLED needs fixing first, it stays on **Monitor** and [says what](docs/INSTALL.md#3-go-through-the-set-up-check).

`<device>` is whatever you type to open WLED: the controller's name (`wled-<xxxxxx>.local` by default) or its IP address. [Can't find it?](docs/INSTALL.md#the-address-of-the-controller)

- **Chinese language support?** Also upload `automatrix-zh.js.gz`.
- **Changed your mind?** Delete the files at `/edit`. Your presets and pictures stay on the controller and keep working.
- **Building a panel from scratch?** See the [installation guide](docs/INSTALL.md#building-a-panel-from-scratch).
- **No panel yet?** On the [hosted page](https://williamqwu.github.io/automatrix-wled/), `Try it with this sample` walks through the three stages with a sample picture. Nothing is connected there, so no effect is played or measured.

## Features

### From picture to preset

Every picture goes through three stages. Each one has sensible defaults, so you can drop in a picture and save it straight away, or adjust anything along the way.

| Stage | What happens |
| --- | --- |
| **1. Reduce** | Automatrix detects the main subject, suggests a square crop and scales it down to 16×16 in five styles: Faithful, Pixel art, Poster, Silhouette and Colour blocks. It warns you when a picture won't be recognisable at this size. |
| **2. Tune** | Choose from three versions (Standard, High contrast and Power saver), each with its estimated current draw. Fine-tune with sliders for brightness, contrast, saturation and dark cutoff. |
| **3. Motion** | Pick from WLED effects that suit the picture, best matches first. An effect can play behind the subject, shade the picture, or wash over it with moving colour. "No effect" is always an option. |

**Save** stores the 16×16 picture on the controller as a GIF and creates a WLED preset for it. Animated GIFs work the same way. What will be saved is shown above the three stages, next to the Save button: the picture as the panel shows it, the choices made, and what the read-back found. On a wide screen it stays in view while you scroll.

<p align="center">
  <img src="docs/images/screenshot-cat.png" alt="The Create view with a cat picture, just saved as a preset: what was saved and what the read-back found at the top, then the three stages: reduced to 16×16, tuned for the current limit, with matching WLED effects" width="49%">
  <img src="docs/images/screenshot-tree.png" alt="The Create view with the Christmas tree picture from the demo, saved the same way after the same three stages" width="49%">
</p>

### Effects that adapt to your picture

A preview in your browser can only tell you so much, so Automatrix checks its work on the actual panel.

It plays each suggested effect on the panel for a couple of seconds, records the frames WLED reports back, and compares them with your picture. If an effect obscures the subject, Automatrix swaps in a gentler version and tries once more. The effect previews in the app are these recordings: what the panel really showed.

The same recordings cap the brightness each preset is saved with, so that its estimated current stays within the limit you configured in WLED. After saving, Automatrix asks WLED once more and steps the brightness down if the limiter is still dimming the picture. All of this works from WLED's current estimate, not from a measurement, so set a limit your power supply can really deliver.

### Presets and playlists

- **Playlists.** Tick `Playlist` and pick two or more effects to save a preset for each, plus a playlist that cycles through them.
- **Several pictures at once.** Drop in several pictures or a folder (the first 50 are used): each goes through the three stages with the suggested choices, without stopping for you, and becomes a preset. A list shows which picture is being worked on and what became of each one; at the end the panel plays them all as one playlist. A batch that was stopped or cut off can go on with the pictures that are left.
- **Presets** lists the presets on the controller. `Show` puts one on the panel; `Edit` takes a preset's picture back through the three stages, for example to give it a different effect.
- **Roll back.** Before every change it makes to the presets, Automatrix keeps a snapshot of them in the browser, up to 12. A snapshot holds the presets, not the pictures.
- **Monitor** shows how the controller is doing: current against the limit, Wi-Fi, memory, storage, what's on the panel, and a log of recent events.

## Extra modes

Pictures and presets are what Automatrix is for. But once a browser can drive the panel directly, there are other things to do with it. Extra modes are optional add-ons, separate from the main app, and Party is the first.

### Party 🎉

> [!NOTE]
> **Experimental.** So far Party has been tried with one panel and desktop browsers, not with phones at a real party. It ships with releases after 0.1.0; until there is one, [build it from source](#development).

Party turns the panel into a drawing game. One person draws on their phone. Everyone else watches the picture appear on the panel, stroke by stroke, and calls out their guesses. Pass the phone around, or split the panel in half and let two people draw at once.

<p align="center">
  <img src="docs/images/screenshot-party.png" alt="The Party page on a phone: a 16×16 drawing board with a house and a sun, nine colours and an eraser, Undo and Next" width="280">
</p>

- Play with word prompts, a timer and team scores. `Quick game` in Options turns all three on at once.
- Try vanishing ink, quicksand and other drawing challenges.
- Turn your favourite drawings into a playlist when the party's over.

Nothing is written to the controller while you play, and the panel goes back to what it was showing when the party ends.

[How to play](docs/PARTY.md#play) · [Installation](docs/PARTY.md#install)

## How it works

Four design choices shape the project: it installs as a single file, it leaves the firmware alone, it processes pictures locally in your browser, and it keeps to a strict storage budget.

- **One file to install.** The whole app is one compressed page, uploaded with WLED's own file editor. There is nothing to flash, and deleting the file removes it.
- **Built on WLED's own interfaces.** Nothing in the firmware or in WLED's interface is changed. Effects and palettes keep their WLED names.
- **Everything runs in the browser.** The ESP32 only stores and shows the result: the 16×16 picture is sent to it, never the original.
- **A strict storage budget.** The app takes at most 10 of the 240 storage blocks (4 KB each) on the controller used for development, and the build fails if it grows beyond that. A still picture takes one block at most; an animation takes more, depending on its frames.

Two more rules follow from these choices:

- **Rules, not models.** Effects are suggested by fixed rules and by measurements of each effect on a real panel.
- **No external requests.** The on-device app talks only to your controller: no cloud service, no telemetry, no account. The one exception is Party's optional entry page, which loads its script from this project's hosted site.

## Compatibility and connectivity

- **Designed for** a 16×16 WS2812B matrix on an ESP32 running WLED 16.0 or later.
- **Tested on** a single device: the [Matrix Light Panel (aryo::node)](https://makerworld.com/en/models/3502183-matrix-light-panel-for-16x16-led-matrix-aryo-node) with a classic ESP32 and WLED 16.0.1.

Other boards, matrix sizes and WLED versions haven't been tested. Automatrix reads the matrix size from WLED instead of assuming 16×16, but nothing else is promised.

### Ways to connect

| Connection | Best for | Support |
| --- | --- | --- |
| Wi-Fi | Everyday use | Full |
| The panel's own hotspot | Offline use, no router needed | Full |
| USB, from the [hosted page](https://williamqwu.github.io/automatrix-wled/) | A quick try with nothing installed | Limited, experimental |

Wi-Fi is recommended for most users. Over USB, Automatrix saves still pictures only, without an effect, and needs Chrome or Edge on a desktop computer. The hosted page can also take the controller's address instead of a cable; that is experimental too, depends on the browser, and has no live preview. The hosted page states these limits on its first screen, next to each way to connect.

[Connection guide](docs/INSTALL.md#ways-to-connect) · [USB support and limitations](docs/USB.md)

## Documentation

- [Installation and troubleshooting](docs/INSTALL.md)
- [Party](docs/PARTY.md)
- [USB connection](docs/USB.md)
- [Development guide](docs/DEVELOPMENT.md)
- [Changelog](CHANGELOG.md)

## Development

You need Python 3.10 or later and Chrome or Edge. There is no Node.js.

```sh
pip install -r requirements-dev.txt

python tools/build.py --sizes                    # build everything and check the size budget
python tools/jsrun.py unit                       # run the unit tests
python tools/mock_wled.py --port 8137            # run a fake controller that serves the app
python tools/build.py --deploy --host <device>   # upload the app to a real controller
```

The build writes the files to upload into `dist/`. Add `--party` to the deploy command to upload the complete Party page as well. The [development guide](docs/DEVELOPMENT.md) covers the code and its rules.

## License

Apache-2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Copyright The Automatrix Authors.

This is an independent project. It is not affiliated with the panel's designer or with the WLED project.

## Acknowledgements

- [WLED](https://github.com/wled/WLED), the firmware Automatrix builds on, and its PixelForge tool.
- [Henning](https://makerworld.com/en/@RLF.X), the designer of the [panel model on MakerWorld](https://makerworld.com/en/models/3502183-matrix-light-panel-for-16x16-led-matrix-aryo-node#profileId-4000749).
- [doublewood](https://makerworld.com/en/@doublewood/upload), for generously providing the hardware used for development and testing.
