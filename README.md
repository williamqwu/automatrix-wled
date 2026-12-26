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

Automatrix for WLED is a single web page that lives on your [WLED](https://github.com/wled/WLED) controller. It reduces any image to 16×16, tunes it for your panel and power budget, suggests matching effects, and saves the result as a WLED preset.

- **One file, no flashing.** Upload it through WLED's file editor; delete it to remove it.
- **Aware of your power supply.** Every candidate comes with an estimate of the current it draws, compared with the limit set in WLED.
- **Private.** Pictures are processed in your browser. No external requests, no telemetry, no account.
- **English and Chinese.**

## Get started

You need the panel (one 16×16 WS2812B matrix on an ESP32) and a current web browser on a phone or a computer.

1. **Build the panel.** Print and assemble the model from MakerWorld, linked above.
2. **Set up WLED.** Put WLED 16.0 or later on the ESP32 with the [WLED web installer](https://install.wled.me/) and connect it to your Wi-Fi as the [WLED getting-started guide](https://kno.wled.ge/basics/getting-started/) describes. The matrix's data input (the end marked DIN) goes to one GPIO of the ESP32: enter that same GPIO, and a length of 256, in WLED under Config > LED & Hardware. The device used for development uses GPIO 4. Then set up the 16×16 matrix under Config > 2D Configuration.
3. **Add this page.** If your panel already runs WLED, this is the only step:
   1. Download `automatrix.htm.gz` from the [releases page](../../releases). Do not unpack it.
   2. Open `http://<device-ip>/edit` and upload the file there. `<device-ip>` is the address you type to open WLED.
   3. Open `http://<device-ip>/automatrix.htm`.

> [!IMPORTANT]
> There is no release yet. Until there is one, build the file yourself; see [Development](#development).

The page follows the browser's language on the first visit; you can switch in Settings. For Chinese, also upload `automatrix-zh.js.gz`, which holds the Chinese texts.

To remove the page, delete these files on the `/edit` page. Presets and pictures you saved stay on the device and keep working without the page.

[docs/INSTALL.md](docs/INSTALL.md) has the detailed steps, the set-up check and a troubleshooting list.

> [!NOTE]
> **Built for one panel.** Development uses one device: that panel with a classic ESP32 and WLED 16.0.1. Other boards, matrix sizes and WLED versions have not been tested.

## What it does

A picture goes through three stages. Each stage has a default, so you can drop a picture and save it without changing anything, or adjust any stage on the way.

| Stage | What happens |
| --- | --- |
| **1. Reduce** | The page looks for the subject, suggests a square crop and reduces it to 16×16 in five styles: faithful, pixel, poster, silhouette and blocks. When a picture will not be recognisable at this size, the page says so. |
| **2. Tune** | Three candidates to choose from: Standard, High contrast and Power saver, each with its estimated current. Sliders for brightness, contrast, saturation and dark cutoff allow fine tuning. |
| **3. Motion** | WLED effects that suit the picture, in two groups: relevant ones first, then others that are close. An effect can play behind the subject, shade the picture, or wash over it with moving fields of colour. "No effect" is always one of the choices. Tick two or more to make a playlist. |

Each effect is played on the panel and read back: an effect that buries the picture is toned down and tried once more, and the brightness is set so that the current stays under the limit.

**Save** then stores the 16×16 picture as a GIF on the device and creates the WLED preset for it. Animated GIFs take the same path. Drop a folder, and every picture in it becomes a preset and all of them a playlist.

<p align="center">
  <img src="docs/images/screenshot-cat.png" alt="The Create view with a cat picture: reduced to 16×16, tuned for the current limit, with matching WLED effects" width="49%">
  <img src="docs/images/screenshot-tree.png" alt="The Create view with the Christmas tree picture from the demo, going through the same three stages" width="49%">
</p>

Two more views:

- **Monitor**, where the page opens: whether the device is running well, the current against the limit, Wi-Fi, memory, storage, what is on the panel, and a list of what happened.
- **Presets** lists what is stored. `Edit` takes a preset's picture back into the three stages, for example to give it another effect.

## How it works

- **In the browser.** Everything is computed there. The ESP32 only shows and stores the result: only the 16×16 picture goes to your device, never the original. Settings stay in the browser.
- **Through WLED's own interfaces.** The firmware and WLED's interface are not changed. Effect and palette names are shown as WLED names them.
- **Fixed rules, no model.** Effects are suggested by rules and by measurements of the effects. There is no cloud service.
- **Little left behind.** A run leaves one GIF and its preset on the device, or several presets when you make a playlist.
- **Small.** On the device used for development, the file system has 240 blocks of 4 KB. The page takes at most 10 of them; the build fails when it grows beyond that. A still picture takes about one block plus its entry in the preset file. Animations take more, depending on the number of frames.
- **Reversible.** Before each write to the presets, the page keeps a snapshot of them in the browser. You can roll back to a snapshot from the same browser.

## Connections

- **Wi-Fi:** open the page from the device, as described in [Get started](#get-started).
- **USB:** experimental. The hosted version of the page can talk to the controller over a USB data cable, in Chrome or Edge on a desktop computer. It cannot transfer files, so it does less than the Wi-Fi connection. See [docs/USB.md](docs/USB.md).

## Manual tools

WLED already has good tools for working by hand. The page links to them and does not re-implement them:

| Tool | Address on the device | Use it for |
| --- | --- | --- |
| WLED interface | `/` | effects, palettes, segments, presets |
| PixelForge | `/pixelforge.htm` | placing and editing images by hand |
| Palette editor | `/cpal.htm` | custom palettes |
| File editor | `/edit` | viewing, uploading and deleting files |

## Development

The tools and tests need Python 3.10 or later and Chrome or Edge. There is no Node.js.

```sh
pip install -r requirements-dev.txt

python tools/build.py --sizes            # build the page and check its size
python tools/jsrun.py unit               # run the unit tests
python tools/mock_wled.py --port 8137    # run a fake device that serves the page
```

The build writes `dist/automatrix.htm.gz`, the file to upload, and `dist/automatrix-zh.js.gz`, its Chinese texts. To upload both to a device:

```sh
python tools/build.py --deploy --host <device-ip>
```

[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) describes the code and its rules, and [CHANGELOG.md](CHANGELOG.md) lists what changed.

## License

Apache-2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Copyright The Automatrix Authors.

This is an independent project. It is not affiliated with the panel's designer or with the WLED project.

## Acknowledgements

- [WLED](https://github.com/wled/WLED), the firmware this page relies on, and its PixelForge tool.
- [Henning](https://makerworld.com/en/@RLF.X), the designer of the [panel model on MakerWorld](https://makerworld.com/en/models/3502183-matrix-light-panel-for-16x16-led-matrix-aryo-node#profileId-4000749).
- [doublewood](https://makerworld.com/en/@doublewood/upload), for generously providing the hardware used for development and testing.
