# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Party, a second page (`party.htm`): one person draws on a phone, the panel shows the picture stroke by
  stroke, the others guess. Nine colours, undo, and one tap from one drawing to the next; the brightness
  follows the picture so that the current limit is kept, and the panel is given back when the party ends.
  Nothing is written to the device while people play. See docs/PARTY.md.
- Party options, all off at first: words to draw in three levels or from your own list, a timer, a score
  for two teams, reveal step by step, replay of the strokes, a matching effect for the finished drawing,
  photos and emoji to guess, and large cells for a soft front plate.
- Party rule cards (flashlight, flash, vanishing ink, ink, interference, heavy interference, quicksand),
  a flipbook of two to four pictures, and light charades with the panel's effects.
- Party with several phones: a QR code for the others, one half of the panel each or one picture
  together, and a passcode that gives every phone the same words.
- Party: the drawings of an evening can be saved as presets and a playlist, or downloaded as GIFs.
- Two ways to install Party: an entry page that takes no storage and loads the script from the hosted
  site, checked against a hash, and a complete page of 14 blocks for places without internet.
- Several pictures at once: the batch has a view of its own in the place of the three steps. It names
  the picture that is being worked on, shows a bar, and lists every picture with the preset it became or
  the reason it did not. The result stays on the page, with a button to the presets. A batch that was
  stopped, or that lost the device, can go on with the pictures that are left.
- Hosted page: a first screen that says what Automatrix is, shows a picture next to what a panel makes of
  it, and names the three ways to use it with what each can do, the page on the device first.
- Hosted page: `Try it with this sample` walks through the three steps without a panel. Nothing is
  played or measured there, and Save downloads the 16×16 picture.
- The two pages link to each other: `Party` in the top bar of the main page when Party is on the device,
  `Automatrix: pictures and presets` in Party's Options, and both on the hosted site.
- Party: `Quick game` in Options turns on easy words, a timer of 60 seconds and the score in one tap.
- Party: `Undo` between two drawings takes `Next` back, with the drawing, its word and its point.
- Party: with a score, `No point` ends a drawing that nobody guessed.
- Party: the invitation for other phones carries the other half of the panel and the passcode.
- Presets: a preset without a picture says what it is (its effect, or a playlist and how many presets
  it plays).
- Hosted page over USB: presets can be switched by number. `+` and `−` find the next number that has a
  preset, and the presets saved from the browser are listed by name. A new picture is offered the number
  after the highest known one instead of preset 1.

### Changed

- Create: what will be saved stays in view above the three steps: the picture as the panel shows it,
  the preset name, `Save preset`, the choices made and what was read back. Saving no longer needs a
  scroll to the end of the page.
- Create: the read-back starts with what it means (the picture stays clear, the effect was toned down,
  it still covers the picture) and then gives the figures. The three figures in milliamperes each say
  what they are: `Now` for what the panel draws, the estimate for this picture, the peak of a try-out.
  The two brightness sliders are `Panel brightness` and `Picture brightness`.
- A batch no longer passes through the three steps on the screen, where a click could end up in the
  wrong picture. A preset counts when it is on the device, whatever became of the answer to the request,
  and the playlist is made of the presets that exist. The message at the end no longer claims a
  playlist that was not made.
- After the first-run questions the page opens Create instead of Monitor.
- Presets: `Show` puts a preset on the panel and reads `Showing now` for the one that is on. Deleting a
  preset names the playlists that use it and says when the panel starts with it. Rolling back names the
  presets whose picture is no longer on the device.
- Settings: the set-up check is one line while every check passes, and the buttons at the bottom stay
  in reach on a small screen.
- Hosted page over USB: a preset number that already holds a preset is shown on the panel and asked
  about before it is replaced.
- Party: the word to draw is covered until the person who draws taps it, after `Next` and while Options
  or the drawings are open.
- Party: the score stands at the top of the page, and the team buttons say what they do (`Blue +1`,
  `Orange +1`).
- Party Options: the field for own words and `Reset the score` show only while their switch is on; rule
  cards, flipbook, light charades, large cells and pictures to guess are under `More ways to play`.
- Party: `End the party` opens the drawings of tonight once the panel is given back.
- Party: an empty board says once where to draw and where to look.
- Party's entry page, when it cannot load, names the complete page as the file for a place without
  internet.
- The complete Party page takes 14 storage blocks instead of 13.
- The hosted page says what it cannot do, on its first screen and in a line above the views: over USB
  its functionality is limited. Both places link back to the repository, where the full version is.
- Docs: the ways to connect (Wi-Fi, the panel's own hotspot, USB) and what each of them can do, in
  docs/INSTALL.md, with a short table in the README.
- README: rewritten and shortened. It starts with a quick start for panels that already run WLED, the
  read-back of effects on the panel has a section of its own, and Party is introduced as the first of
  the extra modes. Building a panel from scratch, the comparison of the ways to connect and the list of
  WLED's own tools moved to docs/INSTALL.md; what USB can and cannot do is at the top of docs/USB.md.
- Docs: the controller is opened by its name, `wled-<xxxxxx>.local`, with the IP address as the way out
  when a phone or network does not look up such names. INSTALL says where to find both.

### Fixed

- Tests: a page that downloads a file while a test drives it (the backup in the unit tests) wrote into the
  Downloads folder of whoever ran the tests. Downloads now go to `tests/out/downloads`, or to the folder
  that `AUTOMATRIX_DOWNLOADS` names.
- Effect details that the device sent cut short (WLED 16.0.1 does this now and then, with HTTP 200) left
  the page without effect metadata until it was reloaded. A JSON answer that cannot be read is asked for
  again.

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
