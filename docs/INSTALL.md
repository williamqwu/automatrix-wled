# Installing Automatrix for WLED

You need a 16×16 LED matrix that already works with WLED 16.0 or later on an ESP32, and a phone or
computer on the same network. You do not need to flash anything.

"Already works" includes the wiring: the matrix's data input (the end marked DIN) is connected to one GPIO
of the ESP32, and WLED has that same GPIO and a length of 256 under Config > LED & Hardware. The device
used for development uses GPIO 4. With the wrong GPIO in WLED the panel stays dark.

`<device-ip>` below stands for the address of your controller: the one you type to open WLED.

The names of WLED's settings are those of WLED 16; they may differ a little in other versions.

## 1. Back up first

In WLED, open Config > Security & Updates and download the backup of the presets and of the configuration.
Installing the page does not change either of them, but a backup is worth having.

## 2. Upload the page

1. Download `automatrix.htm.gz` from the releases page of this repository. Do not unpack it, and check
   that the name is still exactly `automatrix.htm.gz`. Some browsers unpack such files or add a number
   to the name.
2. Open `http://<device-ip>/edit`. This is WLED's file editor. If WLED asks for a PIN, it is the settings
   PIN you chose in WLED.
3. Press `Upload File` and choose the file. It then appears in the file list.
4. Open `http://<device-ip>/automatrix.htm` (without `.gz`) and bookmark it.

The page is English. For Chinese, upload a second file the same way: `automatrix-zh.js.gz`, also from
the releases page and also not unpacked. It holds the Chinese texts and takes two more storage blocks.
The page loads it when its language is Chinese; without the file it stays English and Settings says so.

## 3. Go through the set-up check

The page checks the device when it starts. You can see the checks again in Settings. The fixes are made in
WLED's own settings: open `http://<device-ip>/` and choose Config. Reload the page afterwards.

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

- Check that `http://<device-ip>/` opens. If not, the device is off, on another network or has a new
  address.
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
