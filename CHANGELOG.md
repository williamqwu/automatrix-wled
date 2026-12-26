# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-25

First version, for one 16×16 WS2812B matrix on an ESP32 with WLED 16.0 or later.

### Added

- Reduce: subject detection, a square crop and five styles (faithful, pixel, poster, silhouette, blocks).
- Tune: three candidates (Standard, High contrast, Power saver), an estimate of the current compared with
  WLED's limit, and sliders for fine tuning.
- Motion: matching WLED effects in two tiers, played on the panel as a trial, with an optional playlist.
  An effect can play behind the subject, shade the picture, or wash over it with fields of colour.
  Effects that WLED drives with simulated sound are included.
- Read-back: every trial is measured on the frames the panel reports. An effect that buries the picture
  gets one second round in a calmer form, and each preset is saved with the brightness its own
  recording fits under the current limit.
- Monitor, the start view: a health line, eight tiles with history, events and device details.
- Batches: several pictures or a whole folder become one preset each and a playlist of them.
- Calibration with a photo of the panel for the previews (experimental, not yet tried with a real photo).
- Save: one GIF and its WLED preset, checked after writing. When the device reports that the picture is
  held down by the current limiter, the brightness is lowered until it is not, and stored.
- Presets: list with thumbnails, edit, replace picture, delete, and snapshots with roll-back. Pictures
  that are on the device without a preset, such as ones drawn in PixelForge, can be turned into presets.
- Settings: language, front plate, power source and current limit, set-up check with an orientation test
  picture, backup and restore, removal of unused pictures.
- English and Chinese interface, light and dark colours. The Chinese texts are a second, optional file
  on the device, so that the page itself stays within ten storage blocks.
- Experimental USB connection in the hosted version of the page.
- Tools for developers: build with a storage budget, headless tests, a fake WLED device, device backup and
  restore, and checks for private data and missing translations.
