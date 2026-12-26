#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""Draw the fixed set of test pictures for stage 1 into tests/images/.

    python tools/make_test_images.py

Every picture is synthetic: shapes, shading and noise are computed here with fixed seeds, so the set
can be regenerated at any time and contains no third-party or personal material. Needs Pillow and numpy.

Categories (the file name starts with the category):
    icon_    simple shapes on flat backgrounds, some on white
    logo_    geometric marks in two or three colours
    avatar_  cartoon faces
    photo_   photo-like scenes: a shaded object, soft shadow, non-flat background, noise
    scene_   landscapes and textures without a clear subject
    pixel_   existing pixel art (16x16, 32x32, one scaled up eight times, one with transparency)
    text_    two large letters
    anim_    two short animations (GIF)
"""
import math, os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "tests", "images")
SS = 4          # supersampling for drawn shapes
made = []


def save(im, name, **kw):
    im.save(os.path.join(OUT, name), **kw)
    made.append(name)


# ---- drawn pictures (icons, logos, avatars, text) ----
class Art:
    """A canvas that is drawn at SS times the size and scaled down on save. Coordinates are 0..1."""

    def __init__(self, w, h=None, bg=(0, 0, 0)):
        self.w, self.h = w, h or w
        self.im = Image.new("RGB", (self.w * SS, self.h * SS), bg)
        self.d = ImageDraw.Draw(self.im)
        self.k = self.w * SS

    def p(self, pts):
        return [(x * self.k, y * self.k) for x, y in pts]

    def poly(self, pts, fill):
        self.d.polygon(self.p(pts), fill=fill)

    def oval(self, cx, cy, rx, ry, fill, outline=None, width=0):
        k = self.k
        self.d.ellipse([(cx - rx) * k, (cy - ry) * k, (cx + rx) * k, (cy + ry) * k], fill=fill, outline=outline,
                       width=int(width * k))

    def rect(self, x0, y0, x1, y1, fill, r=0):
        k = self.k
        self.d.rounded_rectangle([x0 * k, y0 * k, x1 * k, y1 * k], radius=r * k, fill=fill)

    def line(self, pts, fill, width):
        k = self.k
        self.d.line(self.p(pts), fill=fill, width=int(width * k), joint="curve")
        for x, y in (pts[0], pts[-1]):
            self.oval(x, y, width / 2, width / 2, fill)

    def arc(self, cx, cy, r, a0, a1, fill, width):
        k = self.k
        self.d.arc([(cx - r) * k, (cy - r) * k, (cx + r) * k, (cy + r) * k], a0, a1, fill=fill, width=int(width * k))

    def image(self):
        return self.im.resize((self.w, self.h), Image.LANCZOS)

    def save(self, name):
        save(self.image(), name)


def heart(cx, cy, r):
    pts = []
    for i in range(240):
        t = 2 * math.pi * i / 240
        x = 16 * math.sin(t) ** 3
        y = 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)
        pts.append((cx + x * r / 17, cy - (y + 2.5) * r / 17))
    return pts


def star(cx, cy, r, inner=0.42, n=5, rot=-90):
    pts = []
    for i in range(2 * n):
        a = math.radians(rot + 180 * i / n)
        k = r if i % 2 == 0 else r * inner
        pts.append((cx + k * math.cos(a), cy + k * math.sin(a)))
    return pts


def icons():
    a = Art(256, bg=(0, 0, 0))
    a.poly(heart(.5, .5, .40), (232, 32, 58))
    a.save("icon_heart_black.png")

    # small subject with a lot of white around it: the crop has to find it
    a = Art(320, bg=(255, 255, 255))
    a.poly(heart(.56, .46, .22), (226, 30, 60))
    a.save("icon_heart_white.png")

    a = Art(256, bg=(255, 255, 255))
    a.poly(star(.5, .53, .44), (250, 190, 20))
    a.save("icon_star_white.png")

    a = Art(256, bg=(26, 86, 196))
    a.poly([(.14, .38), (.52, .38), (.52, .18), (.88, .5), (.52, .82), (.52, .62), (.14, .62)], (255, 255, 255))
    a.save("icon_arrow_blue.png")

    a = Art(288, bg=(255, 255, 255))
    a.oval(.5, .5, .40, .40, (255, 204, 32))
    a.oval(.36, .40, .055, .08, (40, 30, 20))
    a.oval(.64, .40, .055, .08, (40, 30, 20))
    a.arc(.5, .50, .24, 25, 155, (40, 30, 20), .05)
    a.save("icon_smiley_white.png")

    a = Art(256, bg=(32, 36, 44))
    a.poly([(.58, .06), (.24, .54), (.46, .54), (.38, .94), (.76, .42), (.54, .42)], (255, 214, 40))
    a.save("icon_bolt_dark.png")

    # dark subject on a light background: it must not vanish when the background turns black
    a = Art(256, bg=(250, 250, 248))
    a.oval(.36, .74, .15, .11, (20, 20, 24))
    a.line([(.49, .74), (.49, .20)], (20, 20, 24), .05)
    a.poly([(.465, .15), (.76, .26), (.76, .44), (.465, .33)], (20, 20, 24))
    a.save("icon_note_white.png")

    # black glyph on a transparent background: nothing to see until it is given a colour
    a = Art(160, bg=(0, 0, 0))
    a.im = Image.new("L", (160 * SS, 160 * SS), 0)
    a.d = ImageDraw.Draw(a.im)
    a.poly([(.5, .10), (.92, .48), (.80, .48), (.80, .88), (.58, .88), (.58, .62), (.42, .62), (.42, .88), (.20, .88), (.20, .48), (.08, .48)], 255)
    alpha = a.image()
    im = Image.new("RGBA", (160, 160), (0, 0, 0, 0))
    im.putalpha(alpha)
    save(im, "icon_home_alpha.png")

    # line art: strokes thinner than a cell of the result
    a = Art(256, bg=(255, 255, 255))
    ink = (30, 34, 40)
    a.d.ellipse([.10 * a.k, .10 * a.k, .90 * a.k, .90 * a.k], outline=ink, width=int(.028 * a.k))
    a.line([(.30, .52), (.45, .67), (.71, .36)], ink, .028)
    a.save("icon_check_thin.png")


def logos():
    a = Art(256, bg=(14, 22, 48))
    k = a.k
    a.d.pieslice([.14 * k, .14 * k, .86 * k, .86 * k], 135, 315, fill=(20, 184, 166))
    a.d.pieslice([.14 * k, .14 * k, .86 * k, .86 * k], 315, 135, fill=(249, 115, 22))
    a.oval(.5, .5, .13, .13, (14, 22, 48))
    a.save("logo_split_dark.png")

    a = Art(256, bg=(242, 239, 232))
    a.poly([(.5, .12), (.90, .84), (.10, .84)], (124, 58, 237))
    a.oval(.5, .60, .15, .15, (250, 204, 21))
    a.save("logo_tri_light.png")

    # wider than tall
    a = Art(384, 256, bg=(0, 0, 0))
    for i, (c, top) in enumerate([((34, 197, 94), .44), ((250, 204, 21), .30), ((239, 68, 68), .14)]):
        a.rect(.30 + i * .14, top, .40 + i * .14, .56, c, r=.02)
    a.save("logo_bars_black.png")

    a = Art(256, bg=(255, 255, 255))
    a.rect(.14, .14, .86, .86, (37, 99, 235), r=.16)
    a.oval(.5, .5, .22, .22, (255, 255, 255))
    a.oval(.5, .5, .10, .10, (244, 63, 94))
    a.save("logo_badge_white.png")

    # dark on dark: found, but too dim to read
    a = Art(256, bg=(0, 0, 0))
    a.poly([(.5, .10), (.86, .24), (.86, .54), (.5, .92), (.14, .54), (.14, .24)], (22, 30, 96))
    a.poly([(.5, .26), (.70, .34), (.70, .52), (.5, .74), (.30, .52), (.30, .34)], (60, 24, 110))
    a.save("logo_shield_dark.png")


def avatars():
    line = (58, 36, 16)
    a = Art(288, bg=(31, 138, 138))
    for sx in (-1, 1):
        a.poly([(.5 + sx * .34, .10), (.5 + sx * .10, .30), (.5 + sx * .36, .46)], line)
        a.poly([(.5 + sx * .31, .17), (.5 + sx * .16, .31), (.5 + sx * .32, .41)], (243, 154, 43))
        a.poly([(.5 + sx * .29, .22), (.5 + sx * .21, .31), (.5 + sx * .30, .37)], (250, 170, 180))
    a.oval(.5, .56, .36, .32, line)
    a.oval(.5, .56, .335, .295, (243, 154, 43))
    a.oval(.5, .68, .17, .13, (255, 250, 240))
    for sx in (-1, 1):
        a.oval(.5 + sx * .15, .50, .055, .075, (20, 20, 20))
        a.oval(.5 + sx * .14, .475, .018, .022, (255, 255, 255))
        a.line([(.5 + sx * .10, .68), (.5 + sx * .30, .64)], line, .008)
        a.line([(.5 + sx * .10, .71), (.5 + sx * .30, .73)], line, .008)
    a.poly([(.46, .62), (.54, .62), (.5, .67)], (236, 110, 130))
    for x in (.42, .5, .58):
        a.poly([(x - .025, .275), (x + .025, .275), (x, .37)], (196, 104, 20))
    a.save("avatar_cat.png")

    a = Art(288, bg=(255, 255, 255))
    dark = (38, 50, 72)
    a.line([(.5, .26), (.5, .13)], dark, .03)
    a.oval(.5, .11, .05, .05, (239, 68, 68))
    a.rect(.16, .26, .84, .84, dark, r=.10)
    a.rect(.185, .285, .815, .815, (143, 167, 196), r=.08)
    for sx in (-1, 1):
        a.rect(.5 + sx * .40 - .04, .46, .5 + sx * .40 + .04, .66, dark, r=.02)
        a.oval(.5 + sx * .16, .48, .095, .095, dark)
        a.oval(.5 + sx * .16, .48, .068, .068, (39, 211, 232))
    a.rect(.32, .66, .68, .75, dark, r=.02)
    for x in (.38, .44, .5, .56, .62):
        a.rect(x - .012, .675, x + .012, .735, (226, 232, 240))
    a.save("avatar_robot.png")

    # shoulders run into the bottom edge
    a = Art(288, bg=(246, 183, 200))
    a.oval(.5, 1.06, .42, .30, (106, 79, 196))
    a.rect(.44, .66, .56, .82, (232, 184, 142))
    a.oval(.5, .42, .31, .34, (74, 44, 26))
    a.rect(.19, .42, .81, .78, (74, 44, 26), r=.10)
    a.oval(.5, .47, .215, .25, (246, 207, 165))
    a.poly([(.26, .36), (.5, .20), (.74, .36), (.70, .22), (.5, .12), (.30, .22)], (74, 44, 26))
    for sx in (-1, 1):
        a.oval(.5 + sx * .09, .46, .028, .036, (30, 20, 20))
        a.oval(.5 + sx * .15, .54, .035, .022, (244, 160, 160))
    a.arc(.5, .52, .09, 30, 150, (200, 50, 70), .022)
    a.save("avatar_girl.png")

    # the same kind of drawing on a background that is not flat
    w = 288
    yy, xx = np.mgrid[0:w, 0:w] / (w - 1)
    g = np.stack([150 + 90 * yy - 30 * xx, 200 - 70 * yy + 20 * xx, 250 - 30 * xx * yy], -1)
    a = Art(w)
    a.im = Image.fromarray(np.clip(g, 0, 255).astype(np.uint8)).resize((w * SS, w * SS), Image.BICUBIC)
    a.d = ImageDraw.Draw(a.im)
    fur, dk = (138, 90, 52), (60, 36, 20)
    for sx in (-1, 1):
        a.oval(.5 + sx * .26, .24, .12, .12, dk)
        a.oval(.5 + sx * .26, .24, .095, .095, fur)
        a.oval(.5 + sx * .26, .24, .05, .05, (214, 160, 120))
    a.oval(.5, .54, .35, .32, dk)
    a.oval(.5, .54, .325, .295, fur)
    a.oval(.5, .66, .16, .12, (226, 192, 150))
    a.oval(.5, .61, .055, .04, (20, 16, 16))
    a.line([(.5, .64), (.5, .70)], (20, 16, 16), .012)
    for sx in (-1, 1):
        a.oval(.5 + sx * .14, .47, .04, .05, (20, 16, 16))
        a.oval(.5 + sx * .13, .455, .013, .016, (255, 255, 255))
    a.save("avatar_bear_gradient.png")


GLYPH = {
    "H": [[(0, 0), (0, 1)], [(1, 0), (1, 1)], [(0, .5), (1, .5)]],
    "I": [[(.5, 0), (.5, 1)], [(.1, 0), (.9, 0)], [(.1, 1), (.9, 1)]],
    "K": [[(0, 0), (0, 1)], [(1, 0), (0, .58)], [(.32, .42), (1, 1)]],
    "A": [[(0, 1), (.5, 0), (1, 1)], [(.2, .64), (.8, .64)]],
    "7": [[(0, 0), (1, 0), (.36, 1)]],
}


def text(name, word, size, bg, fg, x0, gw, gh, gap, top, sw):
    a = Art(*size, bg=bg)
    hk = a.w / a.h
    for i, ch in enumerate(word):
        ox = x0 + i * (gw + gap)
        if ch == "O":
            k = a.k
            a.d.ellipse([ox * k, top * k, (ox + gw) * k, (top + gh) * k], outline=fg, width=int(sw * k))
        else:
            for stroke in GLYPH[ch]:
                a.line([(ox + x * gw, top + y * gh) for x, y in stroke], fg, sw)
    a.save(name)


def texts():
    text("text_hi_black.png", "HI", (256, 256), (0, 0, 0), (255, 221, 51), .16, .28, .50, .14, .25, .085)
    text("text_ok_white.png", "OK", (320, 240), (255, 255, 255), (16, 16, 16), .12, .32, .44, .14, .155, .08)
    text("text_a7_red.png", "A7", (256, 256), (190, 24, 40), (255, 255, 255), .12, .32, .52, .13, .24, .085)


# ---- photo-like pictures ----
def blotch(rs, w, h, cell, amp=1.0):
    """Smooth random field in -amp..amp: coarse noise scaled up."""
    lo = rs.rand(max(2, h // cell), max(2, w // cell)).astype(np.float32)
    im = Image.fromarray(np.uint8(lo * 255)).resize((w, h), Image.BICUBIC)
    return (np.asarray(im, np.float32) / 127.5 - 1) * amp


def soft(mask, r):
    return np.asarray(Image.fromarray(np.uint8(np.clip(mask, 0, 1) * 255)).filter(ImageFilter.GaussianBlur(r)), np.float32) / 255


def grid(w, h):
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    return xx, yy


def sphere(xx, yy, cx, cy, rx, ry, color, light=(-.45, -.6, .66), spec=.5):
    """Shaded ellipsoid. Returns (rgb, alpha)."""
    dx, dy = (xx - cx) / rx, (yy - cy) / ry
    r2 = dx * dx + dy * dy
    nz = np.sqrt(np.clip(1 - r2, 0, 1))
    lx, ly, lz = light
    lam = np.clip(dx * lx + dy * ly + nz * lz, 0, 1)
    shade = .28 + .85 * lam
    hl = np.clip(dx * lx + dy * ly + nz * lz, 0, 1) ** 24 * spec
    rgb = np.stack([np.float32(c) * shade + hl for c in color], -1)
    alpha = np.clip((1 - np.sqrt(r2)) * min(rx, ry) + .5, 0, 1)
    return rgb, alpha


def over(img, rgb, alpha):
    return img * (1 - alpha[..., None]) + rgb * alpha[..., None]


def finish(img, rs, noise, name):
    img = img + rs.normal(0, noise, img.shape[:2])[..., None] * .7 + rs.normal(0, noise, img.shape) * .5
    save(Image.fromarray(np.uint8(np.clip(img, 0, 1) * 255 + .5)), name)


def wood(rs, xx, yy, w, h, base):
    grain = np.sin(yy * .9 + blotch(rs, w, h, 24, 4)) * .03 + blotch(rs, w, h, 6, .03)
    return np.stack([np.float32(c) + grain * (1.2 - .2 * i) for i, c in enumerate(base)], -1)


def photos():
    w = h = 256
    xx, yy = grid(w, h)
    xx, yy = xx * 288 / w, yy * 288 / h

    # red apple on a table, blurred foliage behind
    rs = np.random.RandomState(11)
    img = np.stack([.20 + blotch(rs, w, h, 40, .10), .34 + blotch(rs, w, h, 36, .14), .16 + blotch(rs, w, h, 44, .08)], -1)
    table = soft((yy > h * .70).astype(np.float32), 3)
    img = over(img, wood(rs, xx, yy, w, h, (.50, .34, .20)), table)
    img *= (1 - .55 * soft(((xx - 160) / 95) ** 2 + ((yy - 226) / 20) ** 2 < 1, 9))[..., None]
    rgb, al = sphere(xx, yy, 144, 150, 78, 74, (.86, .10, .12))
    rgb[..., 1] += .30 * soft(((xx - 176) / 30) ** 2 + ((yy - 176) / 34) ** 2 < 1, 14) * al
    img = over(img, rgb, al)
    img = over(img, np.float32([.30, .18, .08]), soft((np.abs(xx - 146 - (78 - yy) * .25) < 3.2) & (yy > 54) & (yy < 86), 1))
    lf = ((xx - 172) / 26) ** 2 + ((yy - 66 + (xx - 172) * .35) / 10) ** 2 < 1
    img = over(img, np.float32([.25, .62, .16]) * (1 + blotch(rs, w, h, 10, .12))[..., None], soft(lf, 1))
    finish(img, rs, .020, "photo_apple.png")

    # blue mug on a wooden table against a wall
    rs = np.random.RandomState(12)
    img = np.stack([np.float32(c) - .10 * yy / h + blotch(rs, w, h, 48, .03) for c in (.80, .74, .64)], -1)
    img = over(img, wood(rs, xx, yy, w, h, (.42, .27, .15)), soft((yy > h * .64).astype(np.float32), 2))
    img *= (1 - .5 * soft(((xx - 170) / 90) ** 2 + ((yy - 232) / 16) ** 2 < 1, 8))[..., None]
    ring = np.abs(np.sqrt(((xx - 204) / 34) ** 2 + ((yy - 158) / 42) ** 2) - 1) < .22
    img = over(img, np.float32([.10, .26, .62]), soft(ring & (xx > 196), 1))
    body = (np.abs(xx - 138) < 62) & (yy > 92) & (yy < 232 + 10 * np.sqrt(np.clip(1 - ((xx - 138) / 62) ** 2, 0, 1)))
    u = np.clip((xx - 138) / 62, -1, 1)
    shade = .35 + .75 * np.clip(np.sqrt(1 - u * u) * .8 - u * .45, 0, 1) + .25 * np.exp(-((u + .45) / .12) ** 2)
    img = over(img, np.float32([.13, .34, .78]) * shade[..., None], soft(body, 1))
    rim = ((xx - 138) / 62) ** 2 + ((yy - 92) / 13) ** 2 < 1
    img = over(img, np.float32([.55, .70, .95]), soft(rim, 1))
    img = over(img, np.float32([.18, .10, .06]), soft(((xx - 138) / 54) ** 2 + ((yy - 93) / 9) ** 2 < 1, 1))
    finish(img, rs, .018, "photo_mug.png")

    # small yellow flower, off centre, in dark foliage
    rs = np.random.RandomState(13)
    img = np.stack([.10 + blotch(rs, w, h, 30, .06), .24 + blotch(rs, w, h, 26, .12), .09 + blotch(rs, w, h, 34, .05)], -1)
    img = over(img, np.float32([.16, .42, .14]), soft(np.abs(xx - 192 - (yy - 120) * .12) < 2.5, 1) * (yy > 120) * .9)
    fx, fy = 190, 112
    for i in range(7):
        a = 2 * math.pi * i / 7
        px, py = fx + 17 * math.cos(a), fy + 17 * math.sin(a)
        ca, sa = math.cos(a), math.sin(a)
        e = (((xx - px) * ca + (yy - py) * sa) / 15) ** 2 + ((-(xx - px) * sa + (yy - py) * ca) / 8.5) ** 2 < 1
        img = over(img, np.float32([.98, .84, .12]) * (.9 + .1 * math.cos(a + 2)), soft(e, .8))
    rgb, al = sphere(xx, yy, fx, fy, 9, 9, (.85, .42, .05), spec=.2)
    img = over(img, rgb, al)
    finish(img, rs, .020, "photo_flower_small.png")

    # low contrast: a beige ball on a grey-brown surface
    rs = np.random.RandomState(14)
    img = np.stack([np.float32(c) + blotch(rs, w, h, 28, .05) + blotch(rs, w, h, 7, .025) for c in (.47, .43, .38)], -1)
    img *= (1 - .35 * soft(((xx - 156) / 80) ** 2 + ((yy - 214) / 16) ** 2 < 1, 9))[..., None]
    rgb, al = sphere(xx, yy, 144, 148, 70, 70, (.60, .55, .48), spec=.15)
    img = over(img, rgb, al)
    finish(img, rs, .022, "photo_ball_lowcontrast.png")

    # yellow duck on water
    rs = np.random.RandomState(15)
    rip = np.sin(yy * .55 + blotch(rs, w, h, 30, 3)) * .035 + blotch(rs, w, h, 50, .05)
    img = np.stack([.10 + .10 * yy / h + rip * .6, .34 + .18 * yy / h + rip, .62 + .14 * yy / h + rip * 1.2], -1)
    img *= (1 - .30 * soft(((xx - 150) / 84) ** 2 + ((yy - 210) / 14) ** 2 < 1, 6))[..., None]
    rgb, al = sphere(xx, yy, 136, 168, 82, 50, (.98, .80, .10), spec=.25)
    img = over(img, rgb, al)
    rgb, al = sphere(xx, yy, 190, 104, 42, 40, (.99, .83, .12), spec=.25)
    img = over(img, rgb, al)
    bk = (xx > 222) & (xx < 262) & (np.abs(yy - 110) < (262 - xx) * .32)
    img = over(img, np.float32([.95, .42, .06]), soft(bk, 1))
    img = over(img, np.float32([.05, .05, .06]), soft((xx - 202) ** 2 + (yy - 94) ** 2 < 30, .8))
    finish(img, rs, .018, "photo_duck.png")

    # studio shot: a bottle on a nearly white background with a soft shadow
    rs = np.random.RandomState(16)
    vig = ((xx - w / 2) ** 2 + (yy - h / 2) ** 2) / (w * w)
    img = np.stack([np.float32(c) - vig * .05 + blotch(rs, w, h, 60, .006) for c in (.965, .96, .955)], -1)
    img *= (1 - .22 * soft(((xx - 160) / 70) ** 2 + ((yy - 250) / 10) ** 2 < 1, 7))[..., None]
    u = np.clip((xx - 144) / 46, -1, 1)
    shade = .40 + .70 * np.clip(np.sqrt(1 - u * u) * .85 - u * .4, 0, 1) + .30 * np.exp(-((u + .5) / .10) ** 2)
    body = (np.abs(xx - 144) < 46) & (yy > 118) & (yy < 250)
    sh = (np.abs(xx - 144) < 46 - (118 - yy) * 1.0) & (yy > 90) & (yy <= 118)
    neck = (np.abs(xx - 144) < 17) & (yy > 58) & (yy <= 92)
    img = over(img, np.float32([.05, .55, .52]) * shade[..., None], soft(body | sh | neck, 1))
    img = over(img, np.float32([.96, .93, .86]) * (shade[..., None] * .5 + .5), soft((np.abs(xx - 144) < 46) & (np.abs(yy - 186) < 30), 1))
    img = over(img, np.float32([.95, .45, .10]) * shade[..., None], soft((np.abs(xx - 144) < 21) & (yy > 36) & (yy <= 60), 1))
    finish(img, rs, .010, "photo_bottle_white.png")

    # busy background: an orange ball with a magenta band on a checked cloth
    rs = np.random.RandomState(17)
    u, v = (xx + yy * .35) / 13, (yy - xx * .2) / 13
    chk = ((np.floor(u) + np.floor(v)) % 2)
    img = np.stack([np.float32(c) + chk * np.float32(k) + blotch(rs, w, h, 50, .04) for c, k in ((.12, .70), (.13, .68), (.20, .58))], -1)
    img = np.asarray(Image.fromarray(np.uint8(np.clip(img, 0, 1) * 255)).filter(ImageFilter.GaussianBlur(.7)), np.float32) / 255
    img *= (1 - .55 * soft(((xx - 168) / 80) ** 2 + ((yy - 214) / 22) ** 2 < 1, 8))[..., None]
    rgb, al = sphere(xx, yy, 144, 142, 76, 76, (.98, .50, .06), spec=.4)
    band = np.abs((yy - 142) + (xx - 144) * .3) < 15
    rgb = np.where(band[..., None], np.float32([.85, .08, .55]) * (rgb[..., :1] / .98), rgb)
    img = over(img, rgb, al)
    finish(img, rs, .014, "photo_ball_checks.png")


def scenes():
    w, h = 320, 240
    xx, yy = grid(w, h)
    rs = np.random.RandomState(21)
    t = yy / h
    img = np.stack([.30 + .55 * t ** 1.5, .55 + .38 * t ** 1.3, .95 - .02 * t], -1)
    for base, amp, col in [(.56, 16, (.48, .62, .66)), (.68, 22, (.30, .50, .34)), (.82, 18, (.14, .36, .16))]:
        ridge = h * base + amp * np.sin(xx / w * (5 + base * 7) + base * 20) + amp * .5 * np.sin(xx / w * 17 + base * 9)
        img = over(img, np.float32(col) * (1 + blotch(rs, w, h, 14, .06))[..., None], soft((yy > ridge).astype(np.float32), 1))
    finish(img, rs, .018, "scene_hills.png")

    rs = np.random.RandomState(22)
    w = h = 256
    f = blotch(rs, w, h, 48) * .5 + blotch(rs, w, h, 20) * .3 + blotch(rs, w, h, 8) * .2
    g = blotch(rs, w, h, 36) * .6 + blotch(rs, w, h, 12) * .4
    img = np.stack([.45 + .50 * f, .42 + .30 * g, .40 - .40 * f + .20 * g], -1)
    finish(img, rs, .020, "scene_noise.png")

    rs = np.random.RandomState(23)
    w, h = 320, 240
    xx, yy = grid(w, h)
    t = yy / h
    stops = [(0, (.10, .06, .28)), (.25, (.45, .12, .42)), (.45, (.90, .32, .22)), (.58, (.99, .70, .25)),
             (.60, (.30, .16, .30)), (1, (.05, .04, .14))]
    img = np.zeros((h, w, 3), np.float32)
    for (t0, c0), (t1, c1) in zip(stops, stops[1:]):
        k = np.clip((t - t0) / (t1 - t0), 0, 1)[..., None]
        img = np.where(((t >= t0) & (t <= t1))[..., None], np.float32(c0) * (1 - k) + np.float32(c1) * k, img)
    img += (np.sin(yy * 1.3 + blotch(rs, w, h, 20, 2)) * .05 * (t > .6))[..., None] * np.float32([1, .6, .4])
    img += blotch(rs, w, h, 40, .03)[..., None]
    finish(img, rs, .016, "scene_sunset.png")


# ---- pixel art ----
def from_rows(rows, pal, mode="RGB"):
    h, w = len(rows), len(rows[0])
    im = Image.new(mode, (w, h))
    im.putdata([pal[ch] for row in rows for ch in row])
    return im


def pixels():
    mush = [
        "................",
        ".....oooooo.....",
        "...oorrrrrroo...",
        "..orrwwrrrrrro..",
        ".orrrwwrrrwwrro.",
        ".orrrrrrrrwwrro.",
        "orrwwrrrrrrrrrro",
        "orrwwrrrwwrrrrro",
        "orrrrrrrwwrrrrro",
        ".oooooooooooooo.",
        "...obbbbbbbbo...",
        "...obbkbbkbbo...",
        "...obbkbbkbbo...",
        "...obbbbbbbbo...",
        "....obbbbbbo....",
        ".....oooooo.....",
    ]
    save(from_rows(mush, {".": (0, 0, 0), "o": (96, 56, 48), "r": (224, 40, 40), "w": (255, 255, 255),
                          "b": (244, 220, 176), "k": (24, 16, 16)}), "pixel_mushroom16.png")

    hrt = [
        "................",
        "................",
        "..oooo....oooo..",
        ".opppho..ohrrro.",
        "opwwpprooprrrrdo",
        "opwpprrrrrrrrrdo",
        "oppprrrrrrrrrrdo",
        "oprrrrrrrrrrrrdo",
        ".orrrrrrrrrrrdo.",
        "..orrrrrrrrrdo..",
        "...orrrrrrrdo...",
        "....orrrrrdo....",
        ".....orrrdo.....",
        "......ordo......",
        ".......oo.......",
        "................",
    ]
    im = from_rows(hrt, {".": (0, 0, 0), "o": (110, 16, 40), "r": (232, 32, 64), "p": (255, 110, 140), "h": (255, 110, 140),
                         "w": (255, 255, 255), "d": (168, 20, 52)})
    save(im.resize((128, 128), Image.NEAREST), "pixel_heart_x8.png")

    # 16x16 with a transparent background
    key = [
        "................",
        "....gggg........",
        "...gyyyyg.......",
        "..gyy..yyg......",
        "..gy....yg......",
        "..gy....yg......",
        "..gyy..yyg......",
        "...gyyyyg.......",
        "....gyyg........",
        ".....gyg........",
        ".....gyg........",
        ".....gyyg.......",
        ".....gyg........",
        ".....gyyg.......",
        ".....gyg........",
        "......g.........",
    ]
    save(from_rows(key, {".": (0, 0, 0, 0), "g": (160, 104, 16, 255), "y": (255, 208, 48, 255)}, "RGBA"), "pixel_key_alpha16.png")

    # 32x32 on a flat dark blue background, drawn without anti-aliasing
    im = Image.new("RGB", (32, 32), (16, 24, 64))
    d = ImageDraw.Draw(im)
    d.ellipse([5, 3, 26, 24], fill=(240, 240, 248))
    d.rectangle([5, 14, 26, 26], fill=(240, 240, 248))
    for x in (5, 13, 21):
        d.polygon([(x, 27), (x + 5, 27), (x + 2, 30), (x + 3, 30)], fill=(240, 240, 248))
    for x in (10, 18):
        d.rectangle([x, 10, x + 3, 15], fill=(24, 24, 40))
        d.rectangle([x + 2, 10, x + 3, 11], fill=(120, 200, 255))
    d.rectangle([13, 19, 18, 20], fill=(232, 96, 128))
    save(im, "pixel_ghost32.png")


# ---- animations ----
def anims():
    n, w = 10, 96
    frames = []
    for i in range(n):
        t = i / n
        x = .16 + .68 * (t * 2 if t < .5 else 2 - t * 2)
        y = .80 - .62 * abs(math.sin(math.pi * t * 2))
        a = Art(w, bg=(0, 0, 0))
        a.oval(x, y, .15, .15, (255, 122, 24))
        a.oval(x - .05, y - .05, .05, .05, (255, 210, 150))
        frames.append(a.image())
    frames[0].save(os.path.join(OUT, "anim_ball.gif"), save_all=True, append_images=frames[1:], duration=80, loop=0)
    made.append("anim_ball.gif")

    n = 12
    frames = []
    for i in range(n):
        a = Art(w, bg=(255, 255, 255))
        for k, col in enumerate([(36, 86, 216), (224, 51, 138), (36, 86, 216), (224, 51, 138)]):
            ang = 2 * math.pi * (i / n / 2 + k / 4)
            p = [(.5, .5)] + [(.5 + .40 * math.cos(ang + s), .5 + .40 * math.sin(ang + s)) for s in (0, .45, .9)]
            a.poly(p, col)
        a.oval(.5, .5, .07, .07, (20, 30, 70))
        frames.append(a.image())
    frames[0].save(os.path.join(OUT, "anim_spin.gif"), save_all=True, append_images=frames[1:], duration=70, loop=0)
    made.append("anim_spin.gif")


def main():
    os.makedirs(OUT, exist_ok=True)
    for f in os.listdir(OUT):
        if f.endswith((".png", ".gif")):
            os.remove(os.path.join(OUT, f))
    for part in (icons, logos, avatars, texts, photos, scenes, pixels, anims):
        part()
    total = 0
    for name in sorted(made):
        size = os.path.getsize(os.path.join(OUT, name))
        total += size
        with Image.open(os.path.join(OUT, name)) as im:
            print(f"{name:32s} {im.size[0]:4d}x{im.size[1]:<4d} {size:8,d} B")
    print(f"{len(made)} files, {total:,} B")


if __name__ == "__main__":
    main()
