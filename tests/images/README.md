# Test pictures

Every file in this folder is drawn by `tools/make_test_images.py`. Nothing here was downloaded,
photographed, scanned or copied from anywhere: shapes, shading and noise are computed by that script
with fixed seeds.

Do not add third-party or personal pictures to this folder, ever. If a new case is needed, draw it in
the script and run it again:

    python tools/make_test_images.py

The script deletes the PNG and GIF files that are here and writes the whole set again. The result is
the same on every run (35 PNG and 2 GIF, about 1.4 MB). It needs Pillow and numpy.

The file name starts with the category:

| Prefix | What it is | What it is for |
|---|---|---|
| `icon_` | simple shapes on flat backgrounds, several on white, one transparent, one thin line drawing | background removal, tight crop, dark-on-light |
| `logo_` | geometric marks in two or three colours, one dark on dark | flat colours, low separation |
| `avatar_` | cartoon faces, one on a gradient | graphics with outlines and detail |
| `photo_` | photo-like pictures: a shaded object, soft shadow, uneven background, noise | subject search without a flat background, low contrast |
| `scene_` | landscapes and a texture | pictures without a subject |
| `pixel_` | pixel art: 16x16, 32x32, one scaled up eight times, one transparent | must come through unchanged |
| `text_` | two large letters | strokes that must stay readable |
| `anim_` | two short animations | one crop and one palette for all frames |

The `photo_` and `scene_` pictures are computed, not photographs. They stand in for photographs in
the tests, and real photographs can behave differently.

`tests/unit/reduce.test.js` runs stage 1 on all of them and writes contact sheets to `tests/out/`
(`reduce_sheet.png` and one `reduce_sheet_<category>.png` per category).
