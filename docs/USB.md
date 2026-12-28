# USB connection

How the hosted page talks to WLED through a USB cable. The code is `src/js/21-serial.x.js`.

Sources are marked: **[source]** read in the WLED v16.0.1 source, **[measured]** seen on the reference
device through the operating system's serial port, **[untested]** not tried on hardware. The Web Serial
code itself has so far only run against a simulated port (`tests/unit/serial.test.js`).

## What you can do over USB

USB is the limited way in: WLED does not transfer files or its settings over USB, and its preset list
cannot be read there. [Ways to connect](INSTALL.md#ways-to-connect) compares it with the page on the
device.

- A still picture is saved as a preset that carries its own pixels, into the preset number you choose.
  The effect you tried with it is not saved. When that number already holds a preset, the panel shows
  it and the page asks before it replaces it.
- Presets are switched by number: `+` and `−` look for the next number that has a preset, and the
  presets saved from this browser are listed by name.
- No animations, folders or playlists; no list of presets and no editing; no backup, restore or
  clean-up; the current limit cannot be changed.
- Opening the USB port can restart the controller.

The rest of this file is for developers.

## Requirements

- Chrome or Edge on a desktop computer, and a page served over https (or from localhost).
  To try it on your own computer: `python tools/build.py --serve`, then open `http://localhost:8765/`
  and press `Connect over USB` on the first screen. Once an address was entered the page remembers it
  and connects by itself; `Connect to another device` in Settings leads back to the first screen.
- A data cable, and the driver of the board's USB chip.
- WLED's serial pins must be free. When something else uses them the device does not answer. [source]
- 115200 baud, 8N1. Only one program can have the port open.
- Opening the port sometimes reboots the device. It answers again after 2 to 3 seconds and shows its boot
  preset. [measured] `connect()` therefore keeps asking for about 12 seconds.

## What the first byte selects [source]

WLED looks at one byte at a time. When it is idle, that byte selects the mode:

| Byte | Meaning | Answer |
| --- | --- | --- |
| `{` | JSON command, up to the matching `}` | only when it contains `"v":true` |
| `C9 DA` | TPM2 frame: 2 length bytes (high first), then RGB data | none |
| `C9 AA` | TPM2 ping | `AC` |
| `Ada` | Adalight frame: count − 1 (high, low), high xor low xor `55`, RGB data | none |
| `L` | read back the pixels, binary | `C9 DA`, length (high, low), RGB data, `36 0A` |
| `l` | read back the pixels, text | JSON array, one number per LED, `0xRRGGBB` (white above that) |
| `O` / `o` | start / stop sending the binary answer after each new frame | any byte other than `O` also stops it |
| `v` | version | `WLED ` and the build number |
| `I` | Improv packet (Wi-Fi set-up) | Improv answer |
| `B0`…`B7` | 115200, 230400, 460800, 500000, 576000, 921600, 1000000, 1500000 baud | a text line at the old speed |

Other bytes are ignored, including the TPM2 end byte `36` and zeros.

- A binary read-back is 774 bytes for 256 LEDs and takes about 80 ms. [measured]
- There is no time limit inside a frame. After an incomplete one, WLED takes everything that follows as pixel
  data. Our retry sends one frame's worth of zeros first, which ends such a frame.
- The two TPM2 length bytes are each divided by 3 and rounded down, so for some sizes (16×8, for example) the
  plain length counts one pixel too few. We declare a slightly larger length in that case.
- 921600 baud works for queries, but 60 frames sent back to back made the device stop answering. [measured]
  We stay at 115200.

## JSON requests

- The body is the same as for `POST /json/state`. WLED drops one byte after the closing brace, so every
  command ends with a newline. [source]
- With `"v":true` the answer is one line, `{"state":{…},"info":{…}}`. A state query is just `{"v":true}`; it
  answers about 2 KB within 0.2 to 0.3 s. [measured]
- A command that cannot be parsed gets no answer at all. When WLED's JSON buffer is busy it prints
  `{"error":3}` and tries the same command again. [source] We ignore that line and wait for the real one.
- WLED does not number its answers, so only one request is under way at a time. A request without an answer
  is sent once more. Do not send relative changes ("toggle", "next preset"): they could be applied twice.

## Realtime mode

- A complete frame puts WLED into realtime mode. Effects stop and the panel shows only pushed frames. The
  mode ends 2.5 s after the last frame by default (the "timeout" sync setting), or at once with
  `{"live":false}`. [source]
- The first frame is not shown [measured]: WLED stores its pixels and then clears the panel as it enters the
  mode [source]. We send the first frame twice, and again after a pause of one second.
- About 14.7 frames per second fit through at 115200 [measured]. We leave a small gap after each frame.
- While the mode is on, state changes are stored but not drawn, and presets wait to be loaded. [source]
  `post()` therefore adds `"live":false` to changes that carry segments, a preset or a playlist.
- Pushed frames use the global brightness, but by default **no gamma correction**, unlike presets. The same
  colours look brighter when pushed and draw more current. [source]
- Pixels are numbered row by row in matrix coordinates, for pushing and for reading, as in the WebSocket live
  view. [source] With "use main segment only" switched on, pushed pixels go to that segment instead.

## Saving a picture as a preset [untested]

`savePixels(id, name, px, bri)` stores a still picture without a file. A `psave` request with `"o":true` is
written to the preset file as sent, so it can carry the pixels in `seg[0].i`. [source]

- It takes two commands: one that sets segment 0 to the whole matrix and removes the others, then the save.
  Both also change what the panel shows.
- A preset is replaced as a whole, so the pixels cannot be spread over several requests. The list is one
  array with runs of equal colours packed; 256 different colours make a command of about 2.5 KB. WLED's
  JSON buffer is at least 24 KB on an ESP32; at an estimated 23 bytes per entry, 256 pixels need about 6 KB.
  Larger lists than about 22 KB are refused.
- Changing a segment's size, orientation or effect makes WLED clear its pixels on the next frame, including
  pixels set by the same command. [source] The preset therefore does not name an effect. If segment 0 has a
  different size or orientation when the preset is loaded, or at start-up, the picture may come up black.
- Switching the light off and on releases the frozen pixels, and the segment's effect takes over. [source]
- The request overwrites whatever is stored under that id. USB cannot read presets, so the caller must ask:
  the hosted page first asks for the preset by its number (see below), and saves over one that answers
  only after the user confirmed.

## Switching presets [untested]

The preset list is a file, so it cannot be read. A preset can still be asked for by its number with `{"ps":N}`.
WLED applies a preset after it has answered the request, and a number without a preset changes nothing
[source], so the page asks for the state again shortly afterwards: when `ps` (or `pl`, for a playlist) is the
number that was asked for, the preset is showing. `UI.seek` in `src/js/58-site.x.js` does this, and `+` and `−`
in the side panel use it to find the next number that has a preset, over twelve numbers at most. The request is
always for one number: a relative request such as "next preset" could be applied twice when it is repeated.

The numbers that were found, and the names of the presets that were saved from this browser, are kept in the
browser under the controller's hardware address and offered as buttons. They can be out of date when presets
were changed from elsewhere; a number that no longer answers is dropped from the list.

So far this has only run against a fake port (`tests/fake_serial.js`, used by `tests/test_e2e.py`).

## Not possible over USB

No file transfer (so no GIFs and no Image effect), no configuration, and no way to read the effect, palette
or preset lists. [source] The hosted page says what follows from that on its first screen and, once it is
connected, in a line above the views: a still picture is saved without its effect, presets are switched by
number, and animations, the preset list, backup and the device's settings need the page on the device. Effect names and flags come from `src/js/45-fxlist.x.js`, generated for WLED 16.0.1.
When the device reports a different number of effects the list is cut or padded to that number, but the
names may then be wrong.
