#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""A fake WLED 16 device for developing and testing Automatrix without hardware.

    python tools/mock_wled.py --port 8137                 # serves dist/automatrix.htm at /automatrix.htm
    python tools/mock_wled.py --port 0 --page my.htm      # any free port (printed), another page
    python tools/mock_wled.py --fresh                     # an empty device: no presets, no pictures

It listens on 127.0.0.1 only and keeps everything, including files, in memory. It imitates the HTTP and
WebSocket interfaces that the page uses, including the habits that matter:
  * presets are applied and saved shortly after the request was answered, not before
  * asking for the preset that is already active does nothing (a running playlist keeps running)
  * a config write without hw.led.fps resets the frame rate to 42
  * only one WebSocket gets the live stream: the one that asked last
  * a segment is cleared on the frame after its geometry or effect changed: pixels sent too early are lost
  * a picture that is being shown can be overwritten, but the panel keeps playing the old one until the
    effect is started again (measured on 16.0.1)
  * files take whole 4096-byte blocks out of 240, small files none
Effects are stand-ins: they move and react to every parameter but do not look like WLED's.

Test switches (not part of WLED)
    GET  /mock/state   segments, files, presets, config, last frame (hex), request log
    POST /mock/reset   back to the start; {"fresh": true|false} chooses which start
    POST /mock/set     {"ver": "0.15.0"}              firmware version
                       {"maxpwr": 1700}               current limit (0 = limiter off)
                       {"matrix": false}              no 2D set-up; or {"w": 8, "h": 8}
                       {"no_effects": ["Image"]}      effects missing from this firmware build
                       {"free_blocks": 0}             file system (nearly) full; null = normal
                       {"fail_next": "/upload"}       next request with this path prefix gets HTTP 500;
                                                      or {"path", "status", "times"}; null = cancel;
                                                      {"path", "cut": true}: HTTP 200, but only the first part
                                                      of the answer, as the firmware does now and then
                       {"drop_ws": 2}                 the next changes that arrive on a socket are ignored without
                                                      a word, as the firmware does with one in a thousand
                       {"offline_ms": 3000}           drop all connections for a while
                       {"latency_ms": 200}            delay every HTTP answer
                       {"live": true}                 pretend that external live data is shown
"""
import argparse, asyncio, copy, hashlib, io, json, math, os, random, sys, time

import numpy as np
from aiohttp import WSMsgType, web
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIXTURE = os.path.join(ROOT, "tests", "fixtures", "wled16.json")
BLOCKS, BLOCK, SMALL, FS_BASE = 240, 4096, 512, 2   # FS_BASE: blocks the file system itself uses
MAX_PIXELS = 128                # colours per request
LIVE_FPS = 14
WS_COOLDOWN = 1.0               # seconds between two state broadcasts
APPLY_DELAY, SAVE_DELAY = 0.03, 0.15
CLEAR_DELAY = 0.03             # a segment is cleared this long after its geometry or effect changed
PALX_PAGE = 8

U8 = {"sx": 255, "ix": 255, "c1": 255, "c2": 255, "c3": 31, "pal": None, "bm": 16, "si": 3, "set": 3, "m12": 7,
      "grp": 255, "spc": 255, "cct": 255}
FLAGS = ("on", "frz", "sel", "rev", "mi", "rY", "mY", "tp", "o1", "o2", "o3")


# ---- pictures ----
def demo_gif():
    """A 16x16 animation: a smiling face on black that winks."""
    frames = []
    for wink in (False, True):
        im = Image.new("RGB", (16, 16))
        d = ImageDraw.Draw(im)
        d.ellipse((2, 2, 13, 13), fill=(255, 190, 0))
        d.point([(5, 6), (6, 6)] if wink else [(5, 6), (5, 7)], fill=(0, 0, 0))
        d.point([(10, 6), (10, 7)], fill=(0, 0, 0))
        d.line([(5, 10), (6, 11), (9, 11), (10, 10)], fill=(200, 0, 0))
        frames.append(im)
    out = io.BytesIO()
    frames[0].save(out, "GIF", save_all=True, append_images=frames[1:], duration=[900, 200], loop=0)
    return out.getvalue()


def decode_gif(data):
    """-> [(seconds, HxWx3 uint8)]; an empty list when the data is not a picture."""
    try:
        im = Image.open(io.BytesIO(data))
        out = []
        for i in range(getattr(im, "n_frames", 1)):
            im.seek(i)
            rgba = np.asarray(im.convert("RGBA")).copy()
            rgba[rgba[..., 3] < 128] = 0
            out.append((max(20, im.info.get("duration") or 100) / 1000, rgba[..., :3]))
        return out
    except Exception:
        return []


def hsv(h, s=1.0, v=1.0):
    h = np.asarray(h, float) % 1.0
    k = (np.array([5.0, 3.0, 1.0]) + h[..., None] * 6) % 6
    return 255 * v * (1 - s * np.clip(np.minimum(k, 4 - k), 0, 1))


def palette_stops(pal):
    """Made-up colours for a numbered palette: 4 stops derived from its id."""
    r = random.Random(pal * 7919)
    base = r.random()
    return hsv(np.array([base + r.uniform(-.25, .25) for _ in range(4)]), r.uniform(.6, 1), 1).round()


# ---- blend modes: a = the layer on top, b = what is below, both 0..1 ----
def _div(a, b):
    return np.where(a > b, b / np.maximum(a, 1e-6), 1.0)


def _hard(a, b):
    return np.where(a < .5, 2 * a * b, 1 - 2 * (1 - a) * (1 - b))


BLEND = [
    lambda a, b: a,                                                         # 0 top
    lambda a, b: b,                                                         # 1 bottom
    lambda a, b: np.minimum(1, a + b),                                      # 2 add
    lambda a, b: np.maximum(0, b - a),                                      # 3 subtract
    lambda a, b: np.abs(a - b),                                             # 4 difference
    lambda a, b: (a + b) / 2,                                               # 5 average
    lambda a, b: a * b,                                                     # 6 multiply
    _div,                                                                   # 7 divide
    np.maximum,                                                             # 8 lighten
    np.minimum,                                                             # 9 darken
    lambda a, b: 1 - (1 - a) * (1 - b),                                     # 10 screen
    lambda a, b: _hard(b, a),                                               # 11 overlay
    _hard,                                                                  # 12 hard light
    lambda a, b: (1 - 2 * a) * b * b + 2 * a * b,                           # 13 soft light
    lambda a, b: np.where(a >= 1, 1.0, np.minimum(1, b / np.maximum(1 - a, 1e-6))),             # 14 dodge
    lambda a, b: np.where(a <= 0, 0.0, np.maximum(0, 1 - (1 - b) / np.maximum(a, 1e-6))),       # 15 burn
    lambda a, b: np.where(a.any(axis=-1, keepdims=True), a, b),             # 16 stencil
]


def number(v, cur, lo, hi):
    """WLED's number forms: 12, "12", "~5", "~-5" (relative). None when it is not a number."""
    if isinstance(v, bool) or v is None:
        return None
    try:
        if isinstance(v, str) and v.startswith("~"):
            v = cur + int(v[1:] or 0)
        return max(lo, min(hi, int(v)))
    except (TypeError, ValueError):
        return None


def flag(v, cur):
    return (not cur) if v == "t" else bool(v)


def color(v):
    """[r,g,b(,w)] or "RRGGBB(WW)" -> [r, g, b], or None."""
    if isinstance(v, str):
        v = v.lstrip("#")
        try:
            raw = bytes.fromhex(v)
        except ValueError:
            return None
        return list(raw[:3]) if len(raw) >= 3 else None
    if isinstance(v, list) and len(v) >= 3:
        return [max(0, min(255, int(x))) for x in v[:3]]
    return None


def merge(dst, src):
    for k, v in src.items():
        if isinstance(v, dict) and isinstance(dst.get(k), dict):
            merge(dst[k], v)
        else:
            dst[k] = v


def blocks_of(size):
    return 0 if size <= SMALL else -(-size // BLOCK)


class Full(Exception):
    pass


class BadRequest(Exception):
    pass


class Device:
    def __init__(self, fresh=False):
        with open(FIXTURE, encoding="utf-8") as f:
            fx = json.load(f)
        self.fresh = fresh
        self.info, self.cfg = fx["info"], fx["cfg"]
        self.effects, self.fxdata, self.palettes = fx["effects"], fx["fxdata"], fx["palettes"]
        self.base_state = {k: v for k, v in fx["state"].items() if k not in ("on", "bri", "ps", "pl", "mainseg", "seg")}
        m = self.info["leds"]["matrix"]
        self.w, self.h, self.is2d = m["w"], m["h"], True
        self.ballast = 0
        self.started = time.monotonic()
        self.pmt = 0
        self.live = False
        self.gifs = {}
        self.frame = np.zeros((self.h, self.w, 3), np.uint8)
        self.files = {"cfg.json": self.dump(self.cfg)}
        presets = {"0": {}} if fresh else fx["presets"]
        self.files["presets.json"] = self.dump(presets)
        if fresh:
            self.cfg["def"]["ps"] = 0
        else:
            self.files["demo.gif"] = demo_gif()
        self.boot()

    # ---- helpers ----
    @staticmethod
    def dump(obj):
        return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

    def now(self):
        return time.monotonic() - self.started

    def boot(self):
        self.started = time.monotonic()
        self.on, self.bri = self.cfg["def"]["on"], self.cfg["def"]["bri"]
        self.transition, self.ps, self.pl, self.mainseg, self.playlist = 0, -1, -1, 0, None
        self.segs = [self.new_seg(self.w, self.h if self.is2d else 1)]
        self.segs[0]["sel"] = True
        boot = self.cfg["def"].get("ps", 0)
        if boot > 0:
            self.apply_preset(boot)

    def new_seg(self, stop, stop_y):
        return {"start": 0, "stop": stop, "startY": 0, "stopY": stop_y, "grp": 1, "spc": 0, "of": 0, "on": True,
                "frz": False, "bri": 255, "cct": 127, "set": 0, "lc": 1, "n": "",
                "col": [[255, 160, 0], [0, 0, 0], [0, 0, 0]], "fx": 0, "sx": 128, "ix": 128, "pal": 0, "c1": 128,
                "c2": 128, "c3": 16, "sel": False, "rev": False, "mi": False, "rY": False, "mY": False, "tp": False,
                "o1": False, "o2": False, "o3": False, "si": 0, "m12": 0, "bm": 0, "px": None, "clear": 0, "held": None}

    def presets(self):
        try:
            p = json.loads(self.files.get("presets.json", b"{}"))
            return p if isinstance(p, dict) else {}
        except ValueError:
            return {}

    # ---- files ----
    def used(self):
        return FS_BASE + sum(blocks_of(len(d)) for d in self.files.values())

    def total_used(self):
        """Blocks in use including the ballast that /mock/set free_blocks asks for."""
        return self.used() + self.ballast

    def set_free(self, n):
        self.ballast = 0 if n is None else max(0, BLOCKS - self.used() - n)

    def write(self, name, data):
        # The old version of a file keeps its blocks until the new one is complete.
        if blocks_of(len(data)) > BLOCKS - self.total_used():
            raise Full(name)
        self.files[name] = data
        if name == "presets.json":
            self.pmt = max(int(self.now()), self.pmt + 1)

    # ---- json ----
    def seg_json(self, i, preset=False, bounds=True):
        s, o = self.segs[i], {"id": i}
        if bounds:
            o.update(start=s["start"], stop=s["stop"])
            if self.is2d:
                o.update(startY=s["startY"], stopY=s["stopY"])
        if not preset:
            o["len"] = s["stop"] - s["start"]
        for k, v in s.items():
            if k in ("start", "stop", "startY", "stopY", "px", "clear", "held") or (k == "n" and not v):
                continue
            o[k] = copy.deepcopy(v)
        return o

    def active(self):
        return [i for i, s in enumerate(self.segs) if s["stop"] > s["start"]]

    def state_json(self):
        return {"on": self.on, "bri": self.bri, **copy.deepcopy(self.base_state), "transition": self.transition,
                "ps": self.ps, "pl": self.pl, "mainseg": self.mainseg, "seg": [self.seg_json(i) for i in self.active()]}

    def info_json(self, sockets=0):
        o, leds, up = copy.deepcopy(self.info), self.cfg["hw"]["led"], self.now()
        o["name"] = self.cfg["id"]["name"]
        o["leds"].update(count=self.w * self.h, pwr=self.power(), fps=min(leds["fps"], 84) - random.randrange(3),
                         maxpwr=leds["maxpwr"], bootps=self.cfg["def"]["ps"], seglc=[1] * len(self.active()))
        o["leds"].pop("matrix", None)
        if self.is2d:
            o["leds"]["matrix"] = {"w": self.w, "h": self.h}
        o["fs"] = {"u": self.total_used() * BLOCK // 1000, "t": BLOCKS * BLOCK // 1000, "pmt": self.pmt}
        o.update(live=self.live, ws=sockets, uptime=int(up), fxcount=len(self.effects), palcount=len(self.palettes),
                 freeheap=o["freeheap"] - random.randrange(2000),
                 time="1970-1-1, %02d:%02d:%02d" % (up // 3600 % 24, up // 60 % 60, up % 60))
        o["wifi"]["rssi"] += random.randrange(-2, 3)
        return o

    def palx(self, page):
        last = (len(self.palettes) - 1) // PALX_PAGE
        page = max(0, min(last, page))
        fixed = {0: None, 1: ["r", "r", "r", "r"], 2: ["c1"], 3: ["c1", "c1", "c2", "c2"], 4: ["c3", "c2", "c1"],
                 5: ["c1", "c1", "c2", "c2", "c3", "c3", "c1"]}
        p = {}
        for i in range(page * PALX_PAGE, min(len(self.palettes), (page + 1) * PALX_PAGE)):
            p[str(i)] = fixed.get(i) or [[int(x)] + [int(c) for c in rgb]
                                         for x, rgb in zip((0, 85, 170, 255), palette_stops(i))]
        return {"m": last, "p": p}

    # ---- changing the state ----
    def apply_seg(self, i, o):
        if not isinstance(o, dict):
            return
        i = number(o.get("id", i), 0, 0, 255)
        if i is None or i >= self.info["leds"]["maxseg"]:
            return
        stop = number(o.get("stop"), 0, 0, 65535)
        if i >= len(self.segs):
            if not stop:
                return
            # As in the firmware, a new segment is one row high until stopY says otherwise.
            self.segs.append(self.new_seg(self.w, 1))
            i = len(self.segs) - 1
        s = self.segs[i]
        if stop == 0 or (s["stop"] == 0 and not stop):
            if stop == 0:
                s.clear()
                s.update(self.new_seg(0, 1))
                if self.mainseg == i:
                    self.mainseg = 0
            return
        size, old = self.shape(s), (s["start"], s["stop"], s["startY"], s["stopY"], s["fx"])
        for k, lim in (("start", self.w), ("stop", self.w), ("startY", self.h), ("stopY", self.h)):
            if self.is2d or k in ("start", "stop"):
                v = number(o.get(k), s[k], 0, lim if self.is2d else self.w * self.h)
                if v is not None:
                    s[k] = v
        if "len" in o and stop is None:
            s["stop"] = min(self.w, s["start"] + (number(o["len"], 0, 0, 65535) or 0))
        if self.shape(s) != size and s["px"] is not None:
            s["px"] = np.zeros((*self.shape(s), 3), np.uint8)
        if "n" in o and str(o["n"] or "") != s["n"]:
            s["n"], s["held"] = str(o["n"] or ""), None
        for k, hi in U8.items():
            v = number(o.get(k), s[k], 0, len(self.palettes) - 1 if hi is None else hi)
            if v is not None:
                s[k] = v
        b = number(o.get("bri"), s["bri"], 0, 255)
        if b is not None:
            s["on"] = b > 0
            s["bri"] = b or s["bri"]
        for n, c in enumerate((o.get("col") or [])[:3]):
            c = color(c)
            if c:
                s["col"][n] = c
        v = number(o.get("fx"), s["fx"], 0, 255)
        if v is not None and v < len(self.effects) and v != s["fx"]:
            s["fx"] = v
        for k in FLAGS:
            if k in o and k != "frz":
                s[k] = flag(o[k], s[k])
        if "frz" in o:
            f = flag(o["frz"], s["frz"])
            if f and not s["frz"]:
                s["px"] = self.draw(s, self.now()).round().astype(np.uint8)
            if not f:
                s["px"] = None
            s["frz"] = f
        if old != (s["start"], s["stop"], s["startY"], s["stopY"], s["fx"]):
            s["clear"] = self.now() + CLEAR_DELAY
            s["held"] = None
        if isinstance(o.get("i"), list):
            self.pixels(s, o["i"])
            if "fx" in o or "stop" in o:
                # A segment that arrives together with its pixels (a preset) keeps them.
                s["clear"] = 0

    def settle(self, s):
        """Carry out the clearing that a geometry or effect change has scheduled."""
        if s["clear"] and self.now() >= s["clear"]:
            s["clear"] = 0
            if s["px"] is not None:
                s["px"][:] = 0

    @staticmethod
    def shape(s):
        return max(0, s["stopY"] - s["startY"]), max(0, s["stop"] - s["start"])

    def pixels(self, s, items):
        """[start, color, color, ...], [start, stop, color], [index, [r,g,b]] and any sequence of them."""
        if not s["frz"]:
            s["frz"], s["px"] = True, np.zeros((*self.shape(s), 3), np.uint8)
        self.settle(s)
        flat, start, stop, seen = s["px"].reshape(-1, 3), 0, 0, 0
        for v in items:
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                if seen == 0:
                    start = abs(int(v))
                else:
                    stop = abs(int(v))
                seen += 1
                continue
            c = color(v)
            if seen < 2 or stop <= start:
                stop = start + 1
            if c:
                flat[start:stop] = c
            start, seen = stop, 0

    def check_request(self, o):
        """Reject what a real controller would choke on, so that a test notices."""
        if not isinstance(o, dict):
            raise BadRequest("not a JSON object")
        segs = o.get("seg")
        n = sum(sum(not isinstance(v, (int, float)) for v in s.get("i", []))
                for s in (segs if isinstance(segs, list) else [segs]) if isinstance(s, dict))
        if n > MAX_PIXELS:
            raise BadRequest(f"{n} colours in one request, at most {MAX_PIXELS} are allowed")

    def apply_state(self, o, preset=0):
        """Apply the immediate part of a state object. Returns True when something changed."""
        before = (self.on, self.bri, self.transition, self.mainseg, self.ps, self.pl)
        segs = [self.seg_json(i) for i in self.active()]
        px = [None if s["px"] is None else s["px"].tobytes() for s in self.segs]
        was_on = self.on
        b = number(o.get("bri"), self.bri, 0, 255)
        if b is not None:
            self.on, self.bri = b > 0, b or self.bri
        if "on" in o:
            self.on = flag(o["on"], was_on)
        self.transition = next((v for v in (number(o.get("transition"), 0, 0, 65535),) if v is not None), self.transition)
        self.mainseg = next((v for v in (number(o.get("mainseg"), 0, 0, 31),) if v is not None), self.mainseg)
        if isinstance(o.get("playlist"), dict):
            self.start_playlist(o["playlist"], preset)
        seg = o.get("seg")
        if isinstance(seg, list):
            for i, s in enumerate(seg):
                self.apply_seg(i, s)
        elif isinstance(seg, dict):
            sel = [i for i in self.active() if self.segs[i]["sel"]] or [self.mainseg]
            for i in ([0] if "id" in seg else sel):
                self.apply_seg(i, seg)
        if o.get("np") and self.playlist:
            self.playlist["due"] = 0
        changed = segs != [self.seg_json(i) for i in self.active()] or \
            px != [None if s["px"] is None else s["px"].tobytes() for s in self.segs]
        if not preset and (changed or self.on != was_on):
            self.ps = -1
            parts = seg if isinstance(seg, list) else [seg]
            if any(isinstance(s, dict) and "fx" in s for s in parts):
                self.stop_playlist()
        return changed or before != (self.on, self.bri, self.transition, self.mainseg, self.ps, self.pl)

    def apply_preset(self, pid, from_playlist=False):
        p = self.presets().get(str(pid))
        if not p or (from_playlist and "playlist" in p):
            return False
        if not from_playlist:
            self.stop_playlist()
        self.apply_state(p, pid)
        if "playlist" not in p:
            self.ps = pid
        return True

    def start_playlist(self, p, pid):
        ids = p.get("ps") or []
        self.stop_playlist()
        if not ids:
            return
        def column(k, default):
            v = p.get(k, default)
            v = (v if isinstance(v, list) else [v]) or [default]
            return [v[min(i, len(v) - 1)] for i in range(len(ids))]
        self.pl = pid or 0
        rows = list(zip(ids, column("dur", 100), column("transition", 0)))
        self.playlist = {"rows": rows, "i": -1, "due": 0, "left": p.get("repeat") or 0, "end": p.get("end") or 0,
                         "r": bool(p.get("r"))}
        self.advance()

    def stop_playlist(self):
        self.playlist, self.pl = None, -1

    def advance(self):
        """Show the next playlist entry when it is due. Returns True when it did."""
        q = self.playlist
        if not q or self.now() < q["due"]:
            return False
        q["i"] += 1
        if q["i"] >= len(q["rows"]):
            q["i"] = 0
            if q["left"] == 1:
                end = q["end"]
                self.stop_playlist()
                if 0 < end < 251:
                    self.apply_preset(end)
                return True
            q["left"] = max(0, q["left"] - 1)
        if q["i"] == 0 and q["r"]:
            random.shuffle(q["rows"])
        pid, dur, tr = q["rows"][q["i"]]
        q["due"] = self.now() + dur / 10 if dur else math.inf
        self.transition = tr
        self.apply_preset(pid, True)
        return True

    def save_preset(self, o):
        pid = number(o.get("psave"), 0, 0, 255)
        if not pid or pid > 250:
            return
        presets = self.presets() or {"0": {}}
        if o.get("o"):
            p = {k: v for k, v in o.items() if k not in ("o", "v", "time", "error", "psave")}
        else:
            p = {}
            if o.get("ib"):
                p.update(on=self.on, bri=self.bri, transition=self.transition, bs=0)
            p["mainseg"] = self.mainseg
            only, bounds = bool(o.get("sc")), bool(o.get("sb"))
            p["seg"] = [self.seg_json(i, True, bounds) for i in self.active() if not only or self.segs[i]["sel"]]
            if bounds and not only:
                p["seg"] += [{"stop": 0}] * (self.info["leds"]["maxseg"] - len(p["seg"]))
        p["n"] = o.get("n") or p.get("n") or f"Preset {pid}"
        if o.get("ql"):
            p["ql"] = o["ql"]
        presets[str(pid)] = p
        self.write("presets.json", self.dump(presets))
        if not o.get("o"):
            self.ps = pid

    def delete_preset(self, pid):
        presets = self.presets()
        if presets.pop(str(pid), None) is not None:
            self.write("presets.json", self.dump(presets))

    def set_cfg(self, patch):
        if "fps" not in ((patch.get("hw") or {}).get("led") or {}):
            self.cfg["hw"]["led"]["fps"] = 42
        merge(self.cfg, patch)
        self.write("cfg.json", self.dump(self.cfg))

    def set_matrix(self, m):
        self.is2d = bool(m)
        if isinstance(m, dict):
            self.w, self.h = int(m["w"]), int(m["h"])
        elif m:
            self.w, self.h = 16, 16
        else:
            self.w, self.h = self.w * self.h, 1
        self.segs = [self.new_seg(self.w, self.h)]
        self.segs[0]["sel"] = True
        self.ps = -1
        self.stop_playlist()

    # ---- drawing ----
    def gif(self, name, data=None):
        data = self.files.get(name.lstrip("/")) if data is None else data
        if data is None:
            return []
        key = hashlib.md5(data).digest()
        if key not in self.gifs:
            if len(self.gifs) > 50:
                self.gifs.clear()
            self.gifs[key] = decode_gif(data)
        return self.gifs[key]

    def lookup(self, s, v, t):
        """Palette colour for 0..1 values."""
        cols = np.array(s["col"], float)
        pal = s["pal"]
        if pal == 1:
            return hsv(v * .3 + t * .05)
        stops = {0: cols[:2], 2: cols[:1], 3: cols[[0, 0, 1, 1]], 4: cols[::-1], 5: cols}.get(pal)
        if stops is None:
            stops = palette_stops(pal)
        x = np.linspace(0, 1, len(stops))
        return np.stack([np.interp(v, x, stops[:, c]) for c in range(3)], -1)

    def draw(self, s, t):
        """One layer at full opacity: HxWx3 floats 0..255."""
        h, w = self.shape(s)
        if not h or not w:
            return np.zeros((h, w, 3))
        if s["frz"] and s["px"] is not None:
            return s["px"].astype(float)
        name, speed = self.effects[s["fx"]], s["sx"] / 128
        if name == "Image":
            frames = self.gif(s["n"], s["held"])
            if not frames:
                return np.zeros((h, w, 3))
            at, k = (t * max(speed, 1 / 16)) % sum(d for d, _ in frames), 0
            while at >= frames[k][0] and k < len(frames) - 1:
                at -= frames[k][0]
                k += 1
            f = frames[k][1]
            img = f[np.arange(h) * f.shape[0] // h][:, np.arange(w) * f.shape[1] // w].astype(float)
        elif s["fx"] == 0:
            img = np.broadcast_to(np.array(s["col"][0], float), (h, w, 3)).copy()
        else:
            img = self.effect(s, h, w, t * speed * (-1 if s["o1"] else 1), t)
        if s["tp"]:
            img = img.transpose(1, 0, 2)[np.arange(h) * w // h][:, np.arange(w) * h // w]
        if s["mi"]:
            img = np.concatenate([img[:, :w - w // 2], img[:, :w // 2][:, ::-1]], 1)
        if s["mY"]:
            img = np.concatenate([img[:h - h // 2], img[:h // 2][::-1]], 0)
        return img[::-1 if s["rY"] else 1, ::-1 if s["rev"] else 1]

    def effect(self, s, h, w, p, t):
        """Generic moving patterns. p is the time scaled by the speed slider."""
        y, x = np.mgrid[0:h, 0:w] / max(h, w)
        a = (s["c2"] - 128) / 128 * math.pi + s["fx"]
        u, v = x * math.cos(a) + y * math.sin(a), y * math.cos(a) - x * math.sin(a)
        scale, off = .3 + s["ix"] / 96, s["c1"] / 256
        kind = s["fx"] % 4
        if kind == 0:                       # moving gradient
            k, level = (u * scale + p * .35 + off) % 1, 1.0
        elif kind == 1:                     # sparkles
            n = int(p * 6)
            r = np.random.default_rng([s["fx"], abs(n), n < 0, s["c1"], s["c2"]]).random((2, h, w))
            k, level = r[0], np.where(r[1] < s["ix"] / 700 + .01, 1 - (p * 6) % 1 * .6, 0.0)
        elif kind == 2:                     # plasma
            k = (np.sin(u * 6 * scale + p * 2) + np.sin(v * 5 * scale - p * 1.4) + np.sin((u + v) * 4 + p + off * 6) + 3) / 6
            level = .3 + .7 * k
        else:                               # a bar that sweeps across
            d = np.abs((u + p * .4 + off) % 1 - .5) * 2
            k, level = (v + off) % 1, np.clip(1 - d * 3 / scale, 0, 1)
        if s["o2"]:
            k = 1 - k
        img = self.lookup(s, k, t) * np.broadcast_to(level, (h, w))[..., None]
        if s["o3"]:
            img = np.where(img.max(-1, keepdims=True) < 90, 0, img)
        return img * (.7 + s["c3"] / 31 * .3)

    def render(self):
        t, out = self.now(), np.zeros((self.h, self.w, 3))
        for i in self.active() if self.on else []:
            s = self.segs[i]
            self.settle(s)
            if not s["on"]:
                continue
            view = out[s["startY"]:s["stopY"], s["start"]:s["stop"]]
            a, b, o = self.draw(s, t) / 255, view / 255, s["bri"] / 255
            view[:] = 255 * (b + (BLEND[s["bm"]](a, b) - b) * o)
        self.frame = np.clip(out.round(), 0, 255).astype(np.uint8)
        return self.frame

    def power(self):
        led = self.cfg["hw"]["led"]
        limit, n = led["maxpwr"], self.w * self.h
        if not limit:
            return 0
        g = np.floor(255 * (np.arange(256) / 255) ** self.cfg["light"]["gc"]["col"] + .5)
        ledma = (led.get("ins") or [{}])[0].get("ledma", 55)
        total = g[self.render()].sum() * (self.bri if self.on else 0) / 255 * ledma / 765
        return min(limit, int(120 + n + total))


class Server:
    def __init__(self, page, fresh):
        self.page, self.sockets, self.live_ws = page, set(), None
        self.reset(fresh)
        self.last_push, self.push_task = 0, None

    def reset(self, fresh):
        self.dev = Device(fresh)
        self.log, self.fail, self.latency, self.offline_until, self.drop_ws = [], None, 0, 0, 0

    def note(self, method, path, body=None, status=None):
        e = {"t": round(self.dev.now(), 3), "method": method, "path": path}
        if body is not None:
            e["body"] = body
        if status is not None:
            e["status"] = status
        self.log.append(e)
        del self.log[:-1000]
        return e

    # ---- WebSocket ----
    def si(self):
        return {"state": self.dev.state_json(), "info": self.dev.info_json(len(self.sockets))}

    async def send(self, ws, obj):
        try:
            await ws.send_str(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))
        except (ConnectionError, RuntimeError):
            self.sockets.discard(ws)

    def changed(self):
        """Tell every socket about the new state, at most once per WS_COOLDOWN."""
        if self.push_task is None:
            wait = max(.03, self.last_push + WS_COOLDOWN - time.monotonic())
            self.push_task = asyncio.ensure_future(self.push(wait))

    async def push(self, wait):
        await asyncio.sleep(wait)
        self.push_task, self.last_push = None, time.monotonic()
        text = self.si()
        for ws in list(self.sockets):
            await self.send(ws, text)

    async def ws(self, req):
        ws = web.WebSocketResponse(max_msg_size=65536)
        await ws.prepare(req)
        self.sockets.add(ws)
        self.note("WS", "connect")
        await self.send(ws, self.si())
        try:
            async for m in ws:
                if m.type != WSMsgType.TEXT:
                    continue
                if m.data[:1] == "p":
                    await ws.send_str("pong")
                    continue
                try:
                    o = json.loads(m.data)
                    self.note("WS", "/ws", o)
                    self.dev.check_request(o)
                except (ValueError, BadRequest) as e:
                    self.note("WS", "rejected", str(e))
                    await self.send(ws, {"error": 9})
                    continue
                if o == {"v": True}:
                    await self.send(ws, self.si())
                elif "lv" in o:
                    if o["lv"]:
                        self.live_ws = ws
                    elif self.live_ws is ws:
                        self.live_ws = None
                    await self.send(ws, {"success": True})
                elif self.drop_ws > 0:
                    self.drop_ws -= 1
                    self.note("WS", "dropped", o)
                else:
                    self.change(o)
                    await self.send(ws, self.si() if o.get("v") else {"success": True})
        except (ConnectionError, RuntimeError):
            pass
        finally:
            self.sockets.discard(ws)
            if self.live_ws is ws:
                self.live_ws = None
        return ws

    async def ticker(self):
        """Live stream and playlist timer."""
        due = time.monotonic()
        while True:
            due = max(due + 1 / LIVE_FPS, time.monotonic() - .2)
            await asyncio.sleep(max(0, due - time.monotonic()))
            d = self.dev
            if d.advance():
                self.changed()
            ws = self.live_ws
            if ws is None or ws.closed or time.monotonic() < self.offline_until:
                continue
            head = bytes([76, 2, d.w, d.h]) if d.is2d else bytes([76, 1])
            try:
                await asyncio.wait_for(ws.send_bytes(head + d.render().tobytes()), 2)
            except (ConnectionError, RuntimeError, asyncio.TimeoutError):
                self.live_ws = None

    # ---- changing the state ----
    def later(self, delay, fn, *args):
        dev = self.dev

        def run():
            if self.dev is not dev:
                return
            try:
                fn(*args)
            except Full:
                self.note("FS", "full")
            self.changed()
        asyncio.get_running_loop().call_later(delay, run)

    def change(self, o):
        d = self.dev
        if o.get("rb"):
            self.later(.1, self.reboot)
            return
        if "psave" in o:
            # Without "o" the current state is saved; other fields of the request still apply first.
            if not o.get("o"):
                if d.apply_state({k: v for k, v in o.items() if k in ("on", "bri", "seg", "transition")}):
                    self.changed()
            self.later(SAVE_DELAY, d.save_preset, o)
            return
        if "pdel" in o:
            self.later(0, d.delete_preset, o["pdel"])
        pid = number(o.get("ps"), max(d.ps, 0), 0, 250)
        if pid:
            # The rest of the request is ignored, and the active preset is not applied again.
            if pid != d.ps:
                self.later(APPLY_DELAY, d.apply_preset, pid)
            return
        if d.apply_state(o):
            self.changed()

    def reboot(self):
        self.dev.boot()
        self.offline(1500)

    def offline(self, ms):
        self.offline_until = time.monotonic() + ms / 1000
        for ws in list(self.sockets):
            if ws._req is not None and ws._req.transport is not None:
                ws._req.transport.abort()

    # ---- HTTP ----
    @web.middleware
    async def middleware(self, req, handler):
        mock, method = req.path.startswith("/mock/"), req.method
        entry = None
        if not mock:
            if time.monotonic() < self.offline_until:
                req.transport.abort()
                return web.Response(status=503)
            entry = self.note(method, req.path_qs)
            req["entry"] = entry
            if self.latency:
                await asyncio.sleep(self.latency / 1000)
        if method == "OPTIONS":
            res = web.Response(headers={"Access-Control-Max-Age": "7200"})
        elif entry and self.fail and req.path.startswith(self.fail["path"]):
            await req.read()
            status, cut = self.fail["status"], self.fail.get("cut")
            self.fail["times"] -= 1
            if self.fail["times"] <= 0:
                self.fail = None
            if cut:
                whole = (await handler(req)).body
                res = web.Response(body=whole[:len(whole) * 6 // 10], content_type="application/json")
                entry["cut"] = True
            else:
                res = web.Response(status=status, text="Simulated failure")
        else:
            try:
                res = await handler(req)
            except web.HTTPException as e:
                res = web.Response(status=e.status, text=e.text or e.reason)
            except (BadRequest, ValueError) as e:
                if entry:
                    entry["rejected"] = str(e)
                res = web.json_response({"error": str(e) if mock else 9}, status=400)
            except Full:
                res = web.Response(status=500, text="Insufficient storage")
        if entry:
            entry["status"] = res.status
        if not res.prepared:
            res.headers.update({"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "*",
                                "Access-Control-Allow-Headers": "*", "Cache-Control": "no-cache"})
        return res

    @staticmethod
    def json(obj):
        return web.Response(body=Device.dump(obj), content_type="application/json")

    async def get_json(self, req):
        d, what = self.dev, req.match_info.get("what", "")
        if what == "palx":
            return self.json(d.palx(int(req.query.get("page", 0) or 0)))
        parts = {"state": d.state_json, "cfg": lambda: d.cfg, "effects": lambda: d.effects, "eff": lambda: d.effects,
                 "fxdata": lambda: d.fxdata, "palettes": lambda: d.palettes, "pal": lambda: d.palettes, "si": self.si,
                 "info": lambda: d.info_json(len(self.sockets)),
                 "": lambda: {**self.si(), "effects": d.effects, "palettes": d.palettes}}
        if what not in parts:
            raise web.HTTPNotImplemented()
        return self.json(parts[what]())

    async def post_json(self, req):
        what = req.match_info.get("what", "")
        if what not in ("", "si", "state", "cfg"):
            raise web.HTTPNotImplemented()
        o = json.loads(await req.text())
        req["entry"]["body"] = o
        self.dev.check_request(o)
        if what == "cfg":
            self.dev.set_cfg(o)
            self.changed()
            return self.json({"success": True})
        self.change(o)
        if not o.get("v"):
            return self.json({"success": True})
        return self.json(self.dev.state_json() if what == "state" else self.si())

    async def edit(self, req):
        d, q = self.dev, req.query
        if "list" in q:
            return self.json([{"name": n, "type": "file", "size": len(b)} for n, b in sorted(d.files.items())])
        name = q.get("path", "").lstrip("/")
        if q.get("func") == "delete":
            # The firmware cannot delete a picture while an Image effect has it open.
            busy = any(d.effects[s["fx"]] == "Image" and s["n"].lstrip("/") == name and not s["frz"]
                       for s in (d.segs[i] for i in d.active()))
            if busy or d.files.pop(name, None) is None:
                return web.Response(status=500, text="Delete failed")
            return web.Response(text="File deleted")
        if name:
            return self.serve(name)
        return web.Response(text="<title>WLED file editor</title>Placeholder for WLED's file editor.",
                            content_type="text/html")

    async def upload(self, req):
        async for part in await req.multipart():
            if part.name != "data":
                continue
            name, data = (part.filename or "").lstrip("/"), bytes(await part.read())
            req["entry"].update(file=name, size=len(data))
            if not name:
                break
            # An Image effect that is playing this file goes on with the copy it has loaded.
            old = self.dev.files.get(name)
            for s in self.dev.segs:
                if old is not None and s["held"] is None and s["n"].lstrip("/") == name:
                    s["held"] = old
            self.dev.write(name, data)
            return web.Response(text="File Uploaded!")
        return web.Response(status=400, text="No file")

    def serve(self, name):
        data, gz = self.dev.files.get(name), False
        if data is None:
            data, gz = self.dev.files.get(name + ".gz"), True
        if data is None:
            raise web.HTTPNotFound(text="Not found")
        ext = name.rsplit(".", 1)[-1].lower()
        kind = {"json": "application/json", "gif": "image/gif", "htm": "text/html", "html": "text/html",
                "png": "image/png", "jpg": "image/jpeg", "css": "text/css", "js": "application/javascript",
                "gz": "application/x-gzip"}.get(ext, "text/plain")
        return web.Response(body=data, content_type=kind, headers={"Content-Encoding": "gzip"} if gz else {})

    async def get_file(self, req):
        name = req.match_info["name"]
        stock = {"": "WLED's main page", "pixelforge.htm": "WLED's PixelForge page",
                 "cpal.htm": "WLED's palette editor"}.get(name)
        if stock:
            return web.Response(text=f"<!doctype html><title>{stock}</title><p>Placeholder for {stock}.",
                                content_type="text/html")
        if name == "automatrix.htm" and os.path.exists(self.page):
            with open(self.page, "rb") as f:
                return web.Response(body=f.read(), content_type="text/html", charset="utf-8")
        # the page's dictionary file lies next to it; a copy uploaded to the mock's own storage wins
        lang = os.path.join(os.path.dirname(self.page), name)
        if name == "automatrix-zh.js" and name + ".gz" not in self.dev.files and os.path.exists(lang):
            with open(lang, "rb") as f:
                return web.Response(body=f.read(), content_type="application/javascript", charset="utf-8")
        return self.serve(name)

    # ---- test switches ----
    async def mock_state(self, req):
        d = self.dev
        frame = d.render()
        segs = []
        for i in d.active():
            s = d.seg_json(i)
            if d.segs[i]["px"] is not None:
                s["px"] = d.segs[i]["px"].tobytes().hex()
            segs.append(s)
        return self.json({"state": d.state_json(), "info": d.info_json(len(self.sockets)), "cfg": d.cfg,
                          "segments": segs, "files": {n: len(b) for n, b in d.files.items()}, "presets": d.presets(),
                          "w": d.w, "h": d.h, "frame": frame.tobytes().hex(), "ws": len(self.sockets),
                          "live_client": self.live_ws is not None, "blocks": d.total_used(), "log": self.log})

    async def mock_reset(self, req):
        o = json.loads(await req.text() or "{}")
        self.reset(bool(o.get("fresh", self.dev.fresh)))
        self.changed()
        return self.json({"ok": True})

    async def mock_set(self, req):
        o, d = json.loads(await req.text()), self.dev
        known = {"ver", "maxpwr", "matrix", "no_effects", "free_blocks", "fail_next", "offline_ms", "latency_ms", "live", "drop_ws"}
        if set(o) - known:
            raise BadRequest(f"unknown switch: {', '.join(sorted(set(o) - known))}")
        if "ver" in o:
            d.info["ver"] = o["ver"]
        if "maxpwr" in o:
            d.cfg["hw"]["led"]["maxpwr"] = int(o["maxpwr"])
        if "matrix" in o:
            d.set_matrix(o["matrix"])
        for name in o.get("no_effects", []):
            d.effects = ["RSVD" if e == name else e for e in d.effects]
        if "free_blocks" in o:
            d.set_free(o["free_blocks"])
        if "fail_next" in o:
            f = o["fail_next"]
            f = {"path": f} if isinstance(f, str) else f
            self.fail = f and {"status": 500, "times": 1, **f}
        if "latency_ms" in o:
            self.latency = o["latency_ms"]
        if "drop_ws" in o:
            self.drop_ws = int(o["drop_ws"])
        if "live" in o:
            d.live = bool(o["live"])
        self.changed()
        if "offline_ms" in o:
            # Answer first, then go away.
            self.offline(o["offline_ms"])
        return self.json({"ok": True})

    def app(self):
        app = web.Application(middlewares=[self.middleware], client_max_size=4 << 20)
        r = app.router
        r.add_get("/ws", self.ws)
        r.add_get("/json", self.get_json)
        r.add_get("/json/{what}", self.get_json)
        r.add_post("/json", self.post_json)
        r.add_post("/json/{what}", self.post_json)
        r.add_get("/edit", self.edit)
        r.add_post("/upload", self.upload)
        r.add_get("/mock/state", self.mock_state)
        r.add_post("/mock/reset", self.mock_reset)
        r.add_post("/mock/set", self.mock_set)
        r.add_get("/{name:.*}", self.get_file)
        return app


async def serve(a):
    srv = Server(os.path.abspath(a.page), a.fresh)
    runner = web.AppRunner(srv.app(), access_log=None)
    await runner.setup()
    await web.TCPSite(runner, "127.0.0.1", a.port).start()
    print(f"mock WLED on http://127.0.0.1:{runner.addresses[0][1]}  (page: /automatrix.htm)", flush=True)
    await srv.ticker()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8137, help="0 picks a free port")
    ap.add_argument("--page", default=os.path.join(ROOT, "dist", "automatrix.htm"), help="file served at /automatrix.htm")
    ap.add_argument("--fresh", action="store_true", help="start without presets and pictures")
    try:
        asyncio.run(serve(ap.parse_args()))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    sys.exit(main())
