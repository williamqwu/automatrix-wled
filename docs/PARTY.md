# Party

A drawing game for the panel. One person draws on a phone, the picture appears on the panel stroke by
stroke, and the others call out what it is. Who draws, what, for how long and who was right is settled
by talking; the page only looks after the picture.

Party is a page of its own, `party.htm`. The main page does not need it and is not changed by it.

Sources are marked where it matters: **[measured]** seen on the reference device (WLED 16.0.1, ESP32,
16×16, limit 850 mA), **[untested]** not tried. Nothing here has been tried in a room full of people yet.

## Install

Both ways put a file on the device with WLED's file editor at `http://<device>/edit`, and both give
the same address: `http://<device>/party.htm`. Use one of them, not both: when both files are on the
device, it serves the entry page. [measured]

| | Entry page | Complete page |
| --- | --- | --- |
| **File from the release** | `party.htm` | `party.htm.gz` (do not unpack it) |
| **Storage on the device** | the entry file only: half a kilobyte, too small to take a block | 14 of the 240 blocks |
| **Internet** | needed each time the page is opened | not needed |
| **For** | at home, on your Wi-Fi | the panel's own hotspot, or anywhere without internet |

**The entry page** is half a kilobyte. It loads the Party script of its version from the hosted site of
this project and names the hash the script must have: the browser does not run a script that differs.
Nothing but that one request leaves your network; the script then talks to the device only. To update,
replace the entry page with the one of the newer release. Without internet the entry page says so, and
names the complete page as the file to use instead. [untested: iPhone Safari, Android Chrome and
the browser inside WeChat. On a computer, Chrome loads it.]

**The complete page** holds everything in one file and makes no request to anywhere else.

To remove Party, delete the file on the `/edit` page. Chinese texts are part of both files.

A computer can also use the hosted page, `party.html` on the hosted site, with a USB cable or the
address of the device. A phone cannot: a page from an https site may not open a socket to the device,
and a phone has no USB connection.

The two pages point to each other. The main page shows `Party` in its top bar when Party is on the
device, and Options in Party ends with `Automatrix: pictures and presets` when the main page is there.
On the hosted site both links are always shown.

## Play

Open the page and draw. There is nothing to choose first. `Quick game` at the top of Options turns on
easy words, a timer of 60 seconds and the score in one tap, for a group that wants a game with rules.

- **Nine colours and an eraser.** LEDs have no black, grey or brown, so the colours are saturated ones.
- **Undo** takes back the last stroke. **Next** clears the panel for the next person; it is the only
  tap a drawing needs.
- **Next can be taken back.** Until the next stroke, `Undo` brings the last drawing back, on the phone
  and on the panel, with its word, and takes away the point it gave. For a tap on the wrong button.
- **The panel dims as the picture fills up.** The current limit set in WLED is kept: a few lines can be
  bright, a full panel cannot. White costs three times as much as red.
- **Lines are completed.** A fast finger leaves gaps between the points a phone reports; the page fills
  them, so a stroke is a line.
- **Finished drawings are kept on the phone**, under `Drawings of tonight` in Options. Nothing is
  written to the device while people play.
- **Between drawings** a calm effect plays on the panel.
- **The panel is given back.** `End the party` in Options, or closing the page, brings back what the
  panel showed before: its preset, playlist or effect.

## Options

Everything is off until somebody turns it on.

| Option | What it does |
| --- | --- |
| Give a word to draw | Easy, medium or hard words, all of them, or your own list (one word per line; it stays in the browser). The word is covered until the person who draws taps it, and covered again after `Next` and while Options or the drawings are open, so that handing the phone on or showing it around gives nothing away. Tap the word once more to get another. |
| Timer, from the first stroke | 45 to 120 seconds. In the last ten seconds the unlit part of the panel slowly turns red, and at the end the whole panel flashes once. The drawing is not locked. |
| Score for two teams | The score stands at the top, a number in each team's colour. `Blue +1` and `Orange +1` give that team the point and clear the panel; `No point` clears it when nobody guessed. A long press on a team's button takes a point back. The panel shows the score as two bars for a moment. |
| Draw first, then reveal it step by step | The panel stays dark while you draw. `Reveal` shows the picture very coarse, `Sharper` adds detail; left alone, it sharpens every five seconds. |
| At the end, play the strokes again | The panel draws the picture once more, in about two seconds, before it clears. |
| At the end, let the drawing move | A matching effect of the panel plays with the finished drawing for five seconds. |
| Photos to guess, Emoji to guess | Ready-made pictures instead of drawings: your own photos, reduced for the panel, or emoji. They are revealed step by step. |
| More ways to play | Folded away until one of them is on: the four rows below, and the pictures to guess. |
| Rule card | A drawing with a twist, see below. One card for the evening or another one for every drawing. |
| Flipbook | Two to four pictures that the panel plays in turn, to draw an action. |
| Light charades | Nobody draws: choose one of six effects of the panel, a palette, speed and intensity to show the word. |
| Large cells (8×8) | Cells of 2×2 LEDs, for a panel behind a soft front plate. [untested on a soft plate] |
| Several phones | See below. |

### Rule cards

| Card | The twist |
| --- | --- |
| Flashlight | The panel shows only a small window around your finger. Lift the finger and the window wanders. |
| Flash | The panel stays dark. `Flash` shows the drawing for a moment, each time a little longer. |
| Vanishing ink | Every dot goes out after five seconds. |
| Ink | The ink runs out. White costs three times as much as red; erasing gives ink back. |
| Interference | An effect plays behind the drawing. |
| Heavy interference | An effect plays over the drawing and covers parts of it. |
| Quicksand | After four seconds the dots fall and pile up. |

### Drawings of tonight

Options lists the finished drawings, and `End the party` opens the list once the panel is given back.
Tap the ones worth keeping, then:

- `Save to the panel` makes one preset per drawing and a playlist of them called `Tonight`, the same way
  the main page saves a picture; with `With a gentle effect behind the drawing` ticked, each gets a calm
  effect that suits it. This is the only time Party writes to the device, it says how much storage the
  drawings take before it does, and it ends the party: the panel plays what was saved.
- `Download as GIF` saves a drawing to the phone, with its strokes as an animation.
- `Delete` removes drawings from the phone.

### Several phones

`Several phones` in Options shows a QR code and the address of the page. Other phones scan it; they must
be in the same network as the panel. When the host opened the page by the controller's name, the code
carries its IP address instead, because not every phone can look up a `.local` name. The phones do not know of each other: each one sends only the dots
drawn on it, and the panel shows them all. What must be the same on every phone is in the code: once
the host has chosen a half, the code gives the phone that scans it the other half, and with `together
with others` the same; the passcode goes with it. The phone says where it draws and has nothing to set.
A phone that opens the plain address is asked instead.

- **The left half, the right half:** two people draw at once, each on a canvas of 8×16.
- **The whole panel, together with others:** everybody adds to one picture. `Next` on the phone that
  began clears the panel.
- **Passcode for the same words:** phones with the same passcode and the same word list get the same
  words in the same order.

A phone shows only its own strokes. Timer and score are kept by each phone for itself. With several
phones nothing plays behind the pictures, and the brightness is one fixed value. There is no room, no
account and no server: when the phone that began leaves, the others simply go on.

## What was measured, and what was not

On the reference device, with the page in a desktop browser, strokes made with the mouse through the
browser's debugging interface, and the LEDs read back through WLED's live view [measured]:

- **The complete page from the device:** ready 3 seconds after the address is opened.
- **From a tap to the LED:** 37 and 51 ms in the middle in two runs of 24 taps, under 100 ms in nine
  cases of ten, 184 ms at most, with the page loaded from the device. While a line is drawn quickly:
  60 ms in the middle, 180 ms in nine cases of ten. The aim was 100 ms. The live view reports a frame
  about every 48 ms, so these numbers are no finer than that.
- **Nothing stays lost.** The device now and then drops a message without saying so: of 70 scribbles of
  126 cells in under a second, far faster than a finger, three were incomplete at first. The page sends
  everything again 0.4 s after the picture came to rest, and once more 1.6 s later; all 70 were complete
  within 0.8 s, most within 0.1 s.
- **Two browsers drawing at once,** one half each, 142 cells together: complete 0.1 to 0.2 s after the
  last stroke. Six connections sending at once are all served, and the device keeps 88 KB of memory free.
- **The panel is given back:** preset and brightness are as before, and the file system is untouched.
- **Rule cards:** vanishing ink is dark after 5.2 s, quicksand has settled after 5.8 s.
- **Heavy interference** uses effects that were measured over a drawing: every dot of the drawing shows
  between one and nine tenths of the time.
- **Light charades** stay under the current limit with 49 of 50 effects; the last one is held at the
  limit by WLED.
- **Over USB** the device applies pixel messages 10 ms apart without loss.

Not tried [untested]:

- a real phone: touch, the entry page in phone browsers, a QR code scanned with a phone camera;
- the panel's own hotspot, and more than two phones;
- whether the colours can be told apart on the panel by eye, whether a drawing can still be guessed
  through the interference cards, and whether the effects of light charades look like their words;
- the Party page over Web Serial with a real cable;
- a soft front plate.

## How it works

The code is in `src/party/`, see [DEVELOPMENT.md](DEVELOPMENT.md#the-party-page).

- **Layers.** While a party runs, the page uses three segments over the whole matrix: segment 0 for an
  effect or a plain colour behind the picture, segment 1 for the picture, frozen, and segment 2 for an
  effect over the picture when a card asks for one. A layer shows wherever it is not exactly black.
- **Only changes are sent,** as pixel writes through WLED's WebSocket: one round every 30 ms.
- **The picture is true in the phone.** The panel only shows it. Whenever the picture has come to rest,
  and after a lost connection or a restart of the device, the whole picture is sent again.
- **Brightness** is worked out from the picture with the same estimate WLED's current limiter uses, and
  only ever goes down while a drawing grows, so the picture does not flicker.
