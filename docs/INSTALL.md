# Installing Automatrix for WLED

You need a 16×16 LED matrix that already works with WLED 16.0 or later on an ESP32, and a phone or
computer on the same network. You do not need to flash anything.

"Already works" includes the wiring and WLED's LED settings. If you start with bare parts, or the panel
stays dark, begin with [Building a panel from scratch](#building-a-panel-from-scratch).

`<device>` below stands for the address of your controller: the one you type to open WLED. See
[The address of the controller](#the-address-of-the-controller) if you do not know it.

The names of WLED's settings are those of WLED 16; they may differ a little in other versions.

## Building a panel from scratch

Skip this section when your panel already shows WLED's effects as a 16×16 matrix.

1. **Build the panel.** Automatrix was made for the
   [Matrix Light Panel for 16x16 LED Matrix (aryo::node)](https://makerworld.com/en/models/3502183-matrix-light-panel-for-16x16-led-matrix-aryo-node)
   on MakerWorld, which holds one 16×16 WS2812B matrix and an ESP32. Print and assemble it.
2. **Install WLED.** Put WLED 16.0 or later on the ESP32 with the
   [WLED web installer](https://install.wled.me/) and connect it to your Wi-Fi as the
   [WLED getting-started guide](https://kno.wled.ge/basics/getting-started/) describes.
3. **Tell WLED where the LEDs are.** The matrix's data input (the end marked DIN) goes to one GPIO of the
   ESP32. Enter that same GPIO, and a length of 256, under Config > LED & Hardware. The device used for
   development uses GPIO 4. With the wrong GPIO in WLED the panel stays dark.
4. **Set up the matrix.** Under Config > 2D Configuration, choose 2D matrix and add one panel, 16 wide
   and 16 high.

## The address of the controller

- **Its name.** WLED answers to a name on your network, so you do not have to look up a number:
  `http://wled-<xxxxxx>.local/`, where `<xxxxxx>` are the last six characters of the controller's MAC
  address. You can give it a name of your own in WLED under Config > WiFi Setup > `mDNS address`. The
  name stays the same when your router hands the controller a new IP address, so it is the one to bookmark.
- **Its IP address,** for when the name does not open. Not every phone and network looks up `.local`
  names: older Android versions do not, and guest networks often block it. The WLED app lists the
  controllers it finds, and so does your router among the devices connected to it.
- **On the panel's own hotspot** the address is `4.3.2.1`; see [Ways to connect](#ways-to-connect).

## 1. Back up first

In WLED, open Config > Security & Updates and download the backup of the presets and of the configuration.
Installing the page does not change either of them, but a backup is worth having.

## 2. Upload the page

1. Download `automatrix.htm.gz` from the releases page of this repository. Do not unpack it, and check
   that the name is still exactly `automatrix.htm.gz`. Some browsers unpack such files or add a number
   to the name.
2. Open `http://<device>/edit`. This is WLED's file editor. If WLED asks for a PIN, it is the settings
   PIN you chose in WLED.
3. Press `Upload File` and choose the file. It then appears in the file list.
4. Open `http://<device>/automatrix.htm` (without `.gz`) and bookmark it.

The page is English. For Chinese, upload a second file the same way: `automatrix-zh.js.gz`, also from
the releases page and also not unpacked. It holds the Chinese texts and takes two more storage blocks.
The page loads it when its language is Chinese; without the file it stays English and Settings says so.

## 3. Go through the set-up check

The page checks the device when it starts. You can see the checks again in Settings. The fixes are made in
WLED's own settings: open `http://<device>/` and choose Config. Reload the page afterwards.

| Check | What it means | What to do when it fails |
| --- | --- | --- |
| WLED version | WLED 16.0 or later is needed. | Update WLED under Config > Security & Updates, after a backup. |
| 2D matrix | WLED knows that the LEDs form a matrix and not a strip. | Config > 2D Configuration: choose 2D matrix and add one panel, 16 wide and 16 high. |
| Matrix size | The matrix is 16×16, the only size that is tested. | Correct the panel size on the same page if your matrix is 16×16. With another size you can go on, but nothing is promised. |
| Image effect | The firmware can show GIF files. | Install a WLED build that includes the Image effect. The standard ESP32 build of 16.0.1 has it. |
| Current limit | WLED's current limiter is on. It keeps the LEDs from drawing more than the power supply can give. | See "Power source and current limit" below, or set it under Config > LED & Hardware. |
| Storage | There is room for new pictures. | Remove unused pictures; see "Troubleshooting". |

### Check the orientation

Settings has an orientation test picture with corner markers and a letter F. Show it and look at the
panel from the front. The F must be upright and readable, and the corners must match the picture on
the screen.

If it does not match, open Config > 2D Configuration in WLED. The settings describe how the LEDs are wired:

- **First LED**: the corner where the wiring starts, seen from the front. A wrong corner turns or
  mirrors the picture.
- **Orientation**: whether the wiring runs along rows (horizontal) or columns (vertical). A wrong
  setting mirrors the picture along a diagonal.
- **Serpentine**: on when every other row runs backwards, as in most ready-made 16×16 matrices. If
  every second line of the picture is reversed, change this one.

Change one setting at a time, save, and look at the test picture again.

## 4. Choose the front plate

In Settings, choose the plate that is mounted on the panel:

- **Grid**: every LED is a sharp square. Pictures are tuned to stay crisp.
- **Soft**: the plate blurs neighbouring LEDs. Pictures are tuned darker, and large areas of colour are
  preferred to fine detail.

## 5. Power source and current limit

In Settings, choose how the panel is powered. The page suggests a current limit for that source where it
can. `Apply limit` writes it to WLED; nothing is changed until you press it.

- Do not set a limit higher than your power supply, cable and board can carry. The suggestion only knows
  what you selected, not the parts you used.
- The limit in WLED is based on an estimate, not on a measurement.
- For a battery there is no suggestion, because it depends on the battery and its converter.
- A computer's USB port may give much less than a charger. If the device restarts when the picture gets
  bright, lower the limit.

A limit of 850 mA is enough for most pictures at a reduced brightness, not for a full white panel. The
page takes this into account when it tunes a picture.

## Ways to connect

There are three ways to reach the panel. They do not offer the same things: the page that lives on the
device does everything, and the hosted page over USB is a limited way in for when you cannot or do not
want to put a file on the device.

| | On the device, over Wi-Fi | On the device, over the panel's own hotspot | Hosted page, over USB |
| --- | --- | --- | --- |
| **How you open it** | `http://<device>/automatrix.htm` | join the panel's network, then `http://4.3.2.1/automatrix.htm` | [the hosted page](https://williamqwu.github.io/automatrix-wled/), then `Connect over USB` |
| **What you need** | the page uploaded once; a phone or computer on the same network | the page uploaded once; no router, no internet | Chrome or Edge on a desktop computer and a USB data cable; nothing on the device |
| Monitor | yes | yes | yes |
| Create a preset from a still picture | yes | yes | yes, but saved without an effect |
| Animations, folders, playlists | yes | yes | no |
| Effects tried and measured on the panel | yes | yes | tried, not saved |
| Presets: list, edit, replace, delete, roll back | yes | yes | no; switch presets by number |
| Settings on the device: current limit, backup, restore, clean-up | yes | yes | no |

**On the device, over Wi-Fi.** The way this guide describes, and the one to use at home. Everything in
the documentation refers to it unless it says otherwise.

**On the device, over the panel's own hotspot.** The same page, for places without a Wi-Fi network. WLED
opens its own access point when it cannot join the network it was set up for; under Config > WiFi Setup >
`AP opens` you can also have it open always. Join that network from the phone or computer. With WLED's
defaults it is called `WLED-AP`, its password is `wled1234`, and the panel is then at `4.3.2.1`: upload
the page at `http://4.3.2.1/edit` if it is not on the device yet, and open
`http://4.3.2.1/automatrix.htm`. The phone has no internet while it is on the panel's network, and the
page needs none.

**Hosted page, over USB.** Experimental. Open
[williamqwu.github.io/automatrix-wled](https://williamqwu.github.io/automatrix-wled/) in Chrome or Edge
on a desktop computer, connect the controller with a USB data cable and press `Connect over USB`. The
panel needs no Wi-Fi for this, and no file is put on the device. USB has a few limitations, because WLED
does not transfer files or its settings over USB and its preset list cannot be read there; the hosted
page names them on its first screen, and [USB.md](USB.md#what-you-can-do-over-usb) lists them.

Besides these three, the hosted page has one more experimental option: it takes the address of a device
instead of a cable. That depends on the browser: Chrome and Edge ask whether the page may reach devices
on your network, other browsers refuse. There is no live preview that way, so effects are not measured
on the panel. When the panel is on your network, open the page from the panel instead.

## WLED's own tools

WLED already has good tools for working by hand. The page links to them and does not re-implement them:

| Tool | Address on the device | Use it for |
| --- | --- | --- |
| WLED interface | `/` | effects, palettes, segments, presets |
| PixelForge | `/pixelforge.htm` | placing and editing images by hand |
| Palette editor | `/cpal.htm` | custom palettes |
| File editor | `/edit` | viewing, uploading and deleting files |

## Party (optional)

Party is a drawing game for the panel and a page of its own; [PARTY.md](PARTY.md) describes it. It is
installed the same way, with one of two files from the releases page:

- `party.htm`, the entry page. The only thing stored is this file of half a kilobyte, which is too
  small to take a storage block. It needs the internet each time the page is opened: it loads the Party
  script from this project's hosted site, and the browser checks the script against a hash that is
  written in the entry page.
- `party.htm.gz`, the complete page. Do not unpack it. It takes 14 storage blocks and needs no internet,
  so it also works on the panel's own hotspot.

Upload one of them on the `/edit` page and open `http://<device>/party.htm` on a phone. If both are on
the device, delete one. For other phones to join, the page must be on the device: they open the same
address, which the host's phone shows as a QR code under Options > `Several phones`.

To update, upload the file of the newer release; an entry page only works with the script of its own
version. To remove Party, delete the file. The main page does not need it.

## Update

Upload the new `automatrix.htm.gz` on the `/edit` page, and the new `automatrix-zh.js.gz` if you use
Chinese. They replace the old files. Then reload the page in the browser. Presets, pictures and your
settings are kept.

## Remove

On the `/edit` page, right-click `automatrix.htm.gz`, choose `Delete` and confirm; do the same for
`automatrix-zh.js.gz` if it is there. WLED's own interface is not affected. Presets and pictures stay on the device and keep working; delete them in WLED if you do
not want them any more.

## Troubleshooting

**The page does not load**

- Check that `http://<device>/` opens. If not, the device is off, on another network or has a new
  address. If you used its name, try its IP address: not every phone and network looks up `.local` names.
- Check on the `/edit` page that the file is there and is called `automatrix.htm.gz`. If it was unpacked
  or renamed on your computer, delete it, download it again and upload it.
- Use `http://`, not `https://`. WLED does not serve https.
- If the page opens but cannot reach the device, close other tabs that show WLED and reload. The
  controller can only serve a few connections at a time.

**The picture is rotated or mirrored**

The wiring settings in WLED do not match your matrix. Follow "Check the orientation" above. This affects
every WLED effect, not only this page.

**The upload is refused because storage is full**

- In Settings, use `Remove unused pictures`. It removes images that no preset uses.
- Delete presets you no longer need, together with their pictures.
- Long animations take the most space. Look at the sizes on the `/edit` page.
- Do not fill the device completely. WLED needs free space to save its own settings.

**The colours are dim**

The picture probably needs more current than the limit allows, and WLED or the page reduces the
brightness to stay within it. Compare the estimated current with the limit in the Tune step. To get
brighter colours:

- use a picture with fewer lit pixels, such as a subject on a black background;
- choose the High contrast candidate;
- raise the limit, but only if your power supply, cable and board can carry it.

**A preset was overwritten or deleted by mistake**

The page keeps snapshots of the presets in the browser. Open Presets and use `Roll back`. This works only
in the browser that made the change. A roll-back does not bring back deleted picture files.
