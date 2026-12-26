#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""Measure effect fingerprints on a real WLED matrix (developer tool).

Stage 3 has to know what every effect looks like before it can say whether the effect suits a picture.
This tool runs each candidate effect alone on the panel for a few seconds, records the live view, and
boils the frames down to six numbers. The raw numbers go to data/fingerprints.json; the byte table the
page ships with is generated from that file into src/js/44-fp.js.

    python tools/fingerprint.py --host <device-ip>          # measure what is missing, then write both files
    python tools/fingerprint.py --host <device-ip> --only "Plasma" --redo --png tests/out/fp
    python tools/fingerprint.py --host <device-ip> --audio  # the audio-reactive effects, on simulated sound
    python tools/fingerprint.py --emit                      # only regenerate 44-fp.js from the JSON
    python tools/fingerprint.py --raw DIR --recompute       # recompute the numbers from saved recordings

Options: --seconds S (default 4) recording time per run; --limit N stop after N effects; --redo measure
again what is already in the JSON; --only NAME (repeatable) restrict to these effects; --png DIR also save
a strip of recorded frames per run to look at; --raw DIR keep the recorded frames (about 20 MB) so that a
changed formula does not need the device again. The address comes from --host or AUTOMATRIX_HOST.
A run whose current still drifts from its first third to its last, because the cycle of the effect is
longer than the recording, is repeated three times as long (JSON: "drift": true if it drifts even then).

What is measured
    Candidates: every effect the device lists, minus reserved slots and Image, Copy Segment, Scrolling Text.
    1D effects stay in; their dimension is noted. Audio-reactive effects (flag v or f in /json/fxdata) are a
    second group, measured with --audio: without a microphone, or with the AudioReactive usermod switched off,
    the firmware feeds them a simulated sound, chosen per segment by "si". They run with the "si" their
    metadata gives (0 for all but one), which is what the firmware uses when the effect is picked, and the
    ones that are not 2D are stretched to bars ("m12": 1), because bars are what makes colour fields of them.
    One that shows nothing or stands still on simulated sound is marked "skip" in the JSON and left out of
    44-fp.js; 43-motion.js offers an audio-reactive effect only when it is in 44-fp.js.
    Each candidate runs on one segment that covers the whole matrix, with two parameter sets:
        set 0   the effect's own defaults (from /json/fxdata)
        set 1   slow and calm: speed = default / 4, intensity = min(default, 96)
    and with three fixed neutral colours (orange, azure, pink) in the colour slots and black in background
    slots (see colours()). An effect without a background slot gets the palette "* Colors 1&2", which
    follows the segment colours. An effect with one gets the palette "Default": there the effect colour is
    colour 1, and with any other palette many effects would paint their background from the palette too.
    The recipes of 43-motion.js use the same rule with the colours of the picture, so the fingerprint
    describes what a recipe really shows. Two different hues are needed: many effects only move through
    the palette, and with a single colour they would look like a flat, still area.

    Six numbers per run (JSON: floats; 44-fp.js: bytes):
        bri    mean of max(r, g, b) over all pixels and frames, 0..1                    byte = 255 x
        lit    share of pixels with max(r, g, b) >= 24                                  byte = 255 sqrt(x)
        rate   turnover per second: absolute difference of two frames / mean frame sum / frame time,
               root mean square over the recording, so that an abrupt change counts for more than a
               smooth one of the same size                                              byte = 255 sqrt(min(1, x / 8))
               (the live view has about 14 frames per second, so anything above 8/s just reads as "fast")
        blob   1 - (mean difference of neighbours / mean difference of any two pixels):
               1 = one flat area, 0 = single-pixel detail                               byte = 255 x
        obey   palette obedience (one value for both sets): set 1 is repeated with pure green in every slot;
               (green share then - green share before) / (1 - green share before)      byte = 255 x
               (an effect that shows nothing during that run is assumed to obey; JSON: "dark": true)
        eq     LED current at brightness 255, as the share of "all pixels full white", 90th percentile
               over the frames, gamma 2.2:  mean of (G[r] + G[g] + G[b]) / 765          byte = 255 sqrt(x)
               so that  mA = ledma * pixels * (byte / 255)^2  (55 mA and 256 pixels: 14,080 mA for byte 255).
               A neutral colour at full value has a share of 0.37; 43-motion.js rescales to the colours
               of the picture in proportion to `obey`.
    Two more bytes follow for an effect that can be a "wash" in 43-motion.js, which lays the effect over the
    picture with hard light (blend mode 12). That is one with fields that fill the frame at a moderate pace:
    in one of the sets blob from 0.45 to 0.967, lit >= 0.55, bri >= 0.12 and rate < 6.5 (WASH below; the
    scoring in 43-motion.js shows nothing outside these bounds).
        eqx    like eq, but the worst frame of both sets                                byte = 255 sqrt(x), rounded up
        wk     the same for what the effect leaves on black under hard light,
               max(0, 2 x - 255) per channel                                            byte = 255 sqrt(x), rounded up
    Mixed offline with fourteen pictures, the worst frame of every such effect stayed below
    max(picture, e) + 0.35 min(picture, e), where e = eqx (1 - black) + wk black and black is the black share
    of the picture. The 90th percentile is far too low for effects that flash.

Small lit shares and slow rates are the ones that matter, hence the square roots. 44-fp.js stores every
byte as one hex digit (steps of 17): two runs of the same effect differ by more than that, because four
seconds catch a different part of a long cycle each time.

The device is put back to the preset it was showing when the tool ends or is interrupted (a process that
is killed outright cannot do that: post {"ps": N} yourself). Nothing is saved on the device: the tool only
posts temporary state and reads the live view.
"""
import argparse, json, math, os, signal, sys, threading, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "fingerprints.json")
OUT_JS = os.path.join(ROOT, "src", "js", "44-fp.js")
FIELDS = ("bri", "lit", "rate", "blob", "obey", "eq")
SKIP = ("Image", "Copy Segment", "Scrolling Text")
RESERVED = ("RSVD", "-", "")
# What the firmware uses for parameters an effect does not give a default for (checked with "fxdef").
BASE = {"sx": 128, "ix": 128, "c1": 128, "c2": 128, "c3": 16, "o1": 0, "o2": 0, "o3": 0, "m12": 0}
LIT = 24
BRI = 16
NEUTRAL, PROBE, BLACK = [[255, 96, 0], [0, 96, 255], [255, 0, 128]], [[0, 255, 0]], [0, 0, 0]


# ---- effect metadata (the same rules are implemented in src/js/43-motion.js) ----
def pool(effects, fxdata):
    """Hard filter. Returns [{id, name, dim, meta, audio}]; dim is '1', '2', '12' or '01' (one colour for all
    pixels), audio marks the audio-reactive effects."""
    out = []
    for i, name in enumerate(effects):
        m = (fxdata[i] if i < len(fxdata) else "").split(";")
        # one effect of 16.0.1 has no flags field: its defaults sit in that place
        if len(m) > 3 and "=" in m[3]:
            m.insert(3, "")
        flags = m[3] if len(m) > 3 else ""
        if name in RESERVED or name in SKIP:
            continue
        out.append({"id": i, "name": name, "dim": "".join(c for c in flags if c in "012") or "1", "meta": m,
                    "audio": "v" in flags or "f" in flags})
    return out


def params(meta, which, audio=False, dim=""):
    """Parameter set 0 (defaults) or 1 (slow and calm) of an effect. Audio-reactive: with "si", and as bars."""
    p = dict(BASE, si=0) if audio else dict(BASE)
    for kv in (meta[4] if len(meta) > 4 else "").split(","):
        k, _, v = kv.partition("=")
        if k in p and v.lstrip("-").isdigit():
            p[k] = int(v)
    if audio and "2" not in dim:
        p["m12"] = 1
    if which:
        p["sx"] >>= 2
        p["ix"] = min(p["ix"], 96)
    return p


def colours(meta, cols, palettes):
    """Colour slots and palette for an effect: background slots black, the others take `cols` in order."""
    lab = (meta[1] if len(meta) > 1 else "").split(",") + ["", "", ""]
    k, col = 0, []
    for i in range(3):
        if lab[i] == "Bg" or (i == 1 and lab[i] == "!"):
            col.append(BLACK)
        else:
            col.append(cols[k % len(cols)])
            k += 1
    return col, palettes.index("Default" if BLACK in col else "* Colors 1&2")


# ---- device ----
class Device:
    def __init__(self, host):
        import requests
        self.host, self.http = host, requests.Session()
        self.ws, self.frames, self.lock, self.alive, self.last, self.drops = None, [], threading.Lock(), False, 0, 0

    def get(self, path):
        return self._retry(lambda: self.http.get(f"http://{self.host}{path}", timeout=8).json())

    def post(self, obj):
        body = json.dumps(obj)
        return self._retry(lambda: self.http.post(f"http://{self.host}/json/state", data=body, timeout=8,
                                                  headers={"Content-Type": "application/json"}).json())

    @staticmethod
    def _retry(fn):
        for attempt in range(6):
            try:
                return fn()
            except Exception as e:
                err = e
                time.sleep(0.5 + attempt)
        raise err

    def _connect(self):
        import websocket
        self.ws = websocket.create_connection(f"ws://{self.host}/ws", timeout=2)
        self.ws.send('{"lv":true}')
        self.last = time.time()

    def live(self):
        self._connect()
        self.alive = True
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        import numpy as np
        while self.alive:
            try:
                m = self.ws.recv()
            except Exception as e:
                m = None
                if type(e).__name__ != "WebSocketTimeoutException":
                    self.last = 0
            if not self.alive:
                break
            if isinstance(m, (bytes, bytearray)) and len(m) > 4 and m[0] == 76 and m[1] == 2:
                w, h = m[2], m[3]
                if len(m) >= 4 + w * h * 3:
                    self.last = time.time()
                    with self.lock:
                        self.frames.append((self.last, np.frombuffer(m[4:4 + w * h * 3], dtype=np.uint8).reshape(h, w, 3).copy()))
            elif time.time() - self.last > 1.5:
                # The device drops the stream now and then: ask again.
                self.drops += 1
                try:
                    self.ws.close()
                except Exception:
                    pass
                try:
                    self._connect()
                except Exception:
                    time.sleep(0.5)

    def record(self, seconds, settle):
        time.sleep(settle)
        with self.lock:
            self.frames.clear()
        time.sleep(seconds)
        with self.lock:
            return list(self.frames)

    def close(self):
        self.alive = False
        try:
            self.ws.send('{"lv":false}')
            self.ws.close()
        except Exception:
            pass


# ---- measurements ----
def measure(frames, gamma=2.2):
    import numpy as np
    # The stream stutters for a moment after an effect change: leave the first frames out.
    frames = frames[3:] if len(frames) > 12 else frames
    a = np.stack([f for _, f in frames]).astype(np.float64)
    t = np.array([t for t, _ in frames])
    n = a.shape[1] * a.shape[2]
    v = a.max(axis=3)
    energy = a.sum(axis=(1, 2, 3))
    span = max(t[-1] - t[0], 1e-3)
    # Frames arrive unevenly and some are lost: use the real time between two frames, but not less than
    # 3/4 of the usual gap, because two frames that arrive together were not drawn together.
    dt = np.diff(t)
    dt = np.maximum(dt, 0.75 * np.median(dt))
    step = np.abs(a[1:] - a[:-1]).sum(axis=(1, 2, 3)) / max(energy.mean(), 1e-9)
    rate, ratem = (float(np.sqrt((step ** 2 / dt).sum() / dt.sum())), float(step.sum() / dt.sum())) if energy.mean() > 0 else (0.0, 0.0)
    # neighbours against any two pixels
    near = (np.abs(a[:, :, 1:] - a[:, :, :-1]).sum() / (a.shape[1] * (a.shape[2] - 1)) +
            np.abs(a[:, 1:] - a[:, :-1]).sum() / ((a.shape[1] - 1) * a.shape[2])) / 2
    s = np.sort(a.reshape(len(a), n, 3), axis=1)
    k = (2 * np.arange(n) - n + 1).reshape(1, n, 1)
    far = (s * k).sum() * 2 / (n * n)
    blob = 1.0 if far < 1e-6 * len(a) else float(np.clip(1 - near / far, 0, 1))
    g = np.round(255 * (np.arange(256) / 255) ** gamma)
    eq = g[a.astype(np.uint8)].sum(axis=(1, 2, 3)) / 765 / n
    # What the effect leaves on a black picture when it lies on top with hard light (blend mode 12):
    # max(0, 2 x - 255) per channel.
    wk = g[np.clip(2 * a - 255, 0, 255).astype(np.uint8)].sum(axis=(1, 2, 3)) / 765 / n
    tot = a.sum()
    # A cycle that is longer than the recording shows as a drift of the current from the first third to the last.
    k = max(1, len(eq) // 3)
    lo, hi = sorted((float(eq[:k].mean()), float(eq[-k:].mean())))
    return {"bri": float(v.mean() / 255), "lit": float((v >= LIT).mean()), "rate": rate, "ratem": ratem, "blob": blob,
            "eq": float(np.percentile(eq, 90)), "eqm": float(eq.mean()), "eqx": float(eq.max()), "wk": float(wk.max()), "drift": hi > 0.01 and hi - lo > 0.3 * hi,
            "green": float(a[:, :, :, 1].sum() / tot) if tot > 0 else 0.0,
            "frames": len(a), "sec": round(float(span), 2)}


def strip(frames, path, count=10, zoom=6):
    """Save `count` frames, evenly spread over the recording, side by side."""
    from PIL import Image
    pick = [frames[int(i * (len(frames) - 1) / max(1, count - 1))][1] for i in range(count)]
    h, w = pick[0].shape[:2]
    im = Image.new("RGB", (count * (w * zoom + 2) - 2, h * zoom), (40, 40, 40))
    for i, f in enumerate(pick):
        im.paste(Image.fromarray(f, "RGB").resize((w * zoom, h * zoom), Image.NEAREST), (i * (w * zoom + 2), 0))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path)


def raw_path(a, name, tag):
    return os.path.join(a.raw, "%s-%s.npz" % ("".join(c if c.isalnum() else "_" for c in name), tag))


def run_effect(dev, e, palettes, a):
    """Both parameter sets of one effect. Returns the entry for the JSON file. dev = None reads saved recordings."""
    import numpy as np
    sets = []
    need = a.seconds * 6

    def rec(p, cols, seconds, settle, tag):
        if not dev:
            if not os.path.exists(raw_path(a, e["name"], tag)):
                return []
            z = np.load(raw_path(a, e["name"], tag))
            return list(zip(z["t"], z["f"]))
        col, pal = colours(e["meta"], cols, palettes)
        for attempt in range(3):
            dev.post({"seg": [{"id": 0, "fx": e["id"], "pal": pal, "col": col, **{k: (bool(v) if k[0] == "o" else v) for k, v in p.items()}}]})
            fr = dev.record(seconds, settle)
            if len(fr) >= max(4, seconds * 6):
                break
        if a.raw and fr:
            os.makedirs(a.raw, exist_ok=True)
            np.savez_compressed(raw_path(a, e["name"], tag), t=np.array([t for t, _ in fr]), f=np.stack([f for _, f in fr]))
        return fr

    for which in (0, 1):
        p = params(e["meta"], which, e.get("audio"), e["dim"])
        if which and p == sets[0]["p"]:
            sets.append(dict(sets[0]))
            continue
        fr = rec(p, NEUTRAL, a.seconds, a.settle, str(which))
        if len(fr) < 4:
            raise RuntimeError("no live frames")
        m = measure(fr)
        # Not a whole cycle yet: look three times as long, once.
        if dev and m["drift"]:
            fr = rec(p, NEUTRAL, 3 * a.seconds, 0, str(which))
            m = measure(fr)
        if a.png:
            strip(fr, os.path.join(a.png, "%s-%d.png" % ("".join(c if c.isalnum() else "_" for c in e["name"]), which)))
        sets.append({"p": p, **{k: round(m[k], 4) for k in ("bri", "lit", "rate", "ratem", "blob", "eq", "eqm", "eqx", "wk", "green")},
                     "frames": m["frames"], "sec": m["sec"], **({"few": True} if len(fr) < need else {}),
                     **({"drift": True} if m["drift"] else {})})
    # Palette obedience, last so that no green is left in a fading effect: the same run in pure green.
    # An effect that is dark during the probe gets a longer second try with set 0. If it stays dark it is
    # assumed to obey and marked "dark".
    fb = rec(sets[1]["p"], PROBE, max(1.5, a.seconds / 2.5), 0.7, "p")
    g = measure(fb) if len(fb) >= 4 else {"bri": 0}
    if dev and g["bri"] < 0.001:
        fb = rec(sets[0]["p"], PROBE, a.seconds, 0.7, "p")
        g = measure(fb) if len(fb) >= 4 else {"bri": 0}
    for s in sets:
        g0 = s.pop("green")
        if g["bri"] < 0.001 or g0 >= 1:
            s["obey"], s["dark"] = 1.0, True
        else:
            s["obey"] = round(float(min(1, max(0, (g["green"] - g0) / (1 - g0)))), 4)
    out = {"dim": e["dim"], "sets": sets}
    if e.get("audio"):
        out["audio"] = True
        if max(s["lit"] for s in sets) < 0.01:
            out["skip"] = "dark"
        elif max(s["rate"] for s in sets) < 0.05:
            out["skip"] = "still"
    return out


# ---- files ----
def load():
    if os.path.exists(DATA):
        with open(DATA, encoding="utf-8") as f:
            return json.load(f)
    return {"version": 1, "firmware": "", "matrix": [0, 0], "fields": list(FIELDS), "neutral": NEUTRAL,
            "sets": ["defaults", "slow: sx = default >> 2, ix = min(default, 96)"], "effects": {}}


def save(db):
    os.makedirs(os.path.dirname(DATA), exist_ok=True)
    tmp = DATA + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write('{\n')
        for k in ("version", "firmware", "matrix", "fields", "neutral", "sets"):
            f.write(' %s: %s,\n' % (json.dumps(k), json.dumps(db[k])))
        f.write(' "effects": {\n')
        names = list(db["effects"])
        for i, n in enumerate(names):
            f.write('  %s: %s%s\n' % (json.dumps(n), json.dumps(db["effects"][n]), "," if i < len(names) - 1 else ""))
        f.write(' }\n}\n')
    os.replace(tmp, DATA)


WASH = lambda s: 0.45 <= s["blob"] < 0.967 and s["lit"] >= 0.55 and s["bri"] >= 0.12 and s["rate"] < 6.5


def to_bytes(s):
    c = lambda x: int(max(0, min(255, round(255 * x))))
    return [c(s["bri"]), c(s["lit"] ** 0.5), c((s["rate"] / 8) ** 0.5), c(s["blob"]), c(s["obey"]), c(s["eq"] ** 0.5)]


def emit(db):
    """Write src/js/44-fp.js. Per effect eleven hex digits, each one byte in steps of 17:
    brightness, lit, rate, blob, current of set 0, the same of set 1, then obedience, which both sets share.
    Two more digits for the effects that can be a wash: the current of their worst frame, alone and on black,
    rounded up."""
    rows = []
    for name, e in db["effects"].items():
        if e.get("skip"):
            continue
        a, b = to_bytes(e["sets"][0]), to_bytes(e["sets"][1])
        up = lambda k: "%x" % min(15, math.ceil(15 * max(x[k] for x in e["sets"]) ** 0.5 - 1e-9))
        peak = up("eqx") + up("wk") if "wk" in e["sets"][0] and any(WASH(x) for x in e["sets"]) else ""
        rows += [name, "".join("%x" % min(15, int(v / 17 + 0.5)) for v in a[:4] + a[5:] + b[:4] + b[5:] + a[4:5]) + peak]
    text = ("// SPDX-License-Identifier: Apache-2.0\n// Copyright The Automatrix Authors\n"
            "// Generated by tools/fingerprint.py from data/fingerprints.json (WLED %s). Do not edit.\n"
            "// FP[effect name] = 12 bytes: parameter sets 0 and 1, each [brightness, lit share, change rate,\n"
            "// blob size, palette obedience, current]; lit share, rate / 8 and current as square roots.\n"
            "// Bytes 13 and 14, where given: the current of the worst frame of both sets, alone and as it is\n"
            "// left on black under hard light; same scale, rounded up.\n"
            "const FP = (() => {\n  const o = {}, a = '%s'.split('|');\n"
            "  for (let i = 0; i < a.length; i += 2) {\n"
            "    const v = [...a[i + 1]].map(c => parseInt(c, 16) * 17);\n"
            "    o[a[i]] = [v[0], v[1], v[2], v[3], v[10], v[4], v[5], v[6], v[7], v[8], v[10], v[9], ...v.slice(11)];\n"
            "  }\n  return o;\n})();\n"
            % (db["firmware"], "|".join(rows).replace("\\", "\\\\").replace("'", "\\'")))
    with open(OUT_JS, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print(f"wrote {os.path.relpath(OUT_JS, ROOT)}: {len(rows) // 2} effects")


def restore(dev, prev):
    """Put back what the panel was showing: its preset when there was one, otherwise the saved segments."""
    try:
        if prev.get("ps", -1) > 0:
            dev.post({"ps": prev["ps"]})
        else:
            segs = prev["seg"] + [{"id": i, "stop": 0} for i in range(len(prev["seg"]), 4)]
            dev.post({"on": prev["on"], "bri": prev["bri"], "transition": prev["transition"], "seg": segs})
        time.sleep(0.6)
        st = dev.get("/json/state")
        print("restored: preset %s, brightness %s, %d segment(s)" % (st.get("ps"), st.get("bri"), len(st.get("seg", []))))
    except Exception as e:
        print("could not restore the device:", e)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--host", default=os.environ.get("AUTOMATRIX_HOST"), help="device address (or set AUTOMATRIX_HOST)")
    ap.add_argument("--seconds", type=float, default=4, help="recording time per run")
    ap.add_argument("--settle", type=float, default=1.2, help="time an effect gets before the recording starts")
    ap.add_argument("--limit", type=int, default=0, help="stop after this many effects")
    ap.add_argument("--only", action="append", default=[], help="measure only this effect (repeatable)")
    ap.add_argument("--redo", action="store_true", help="measure again what is already in the JSON")
    ap.add_argument("--audio", action="store_true", help="measure the audio-reactive effects (on simulated sound) instead of the others")
    ap.add_argument("--png", default="", help="directory for strips of recorded frames")
    ap.add_argument("--raw", default="", help="directory for the recorded frames")
    ap.add_argument("--recompute", action="store_true", help="recompute the JSON from the recordings in --raw, without a device")
    ap.add_argument("--emit", action="store_true", help="only regenerate src/js/44-fp.js from the JSON")
    a = ap.parse_args()
    db = load()
    if a.recompute:
        if not a.raw:
            sys.exit("fingerprint: --recompute needs --raw DIR")
        for name, old in db["effects"].items():
            if os.path.exists(raw_path(a, name, "0")):
                meta = ["", "", "", "", ",".join("%s=%d" % kv for kv in old["sets"][0]["p"].items())]
                db["effects"][name] = run_effect(None, {"name": name, "dim": old["dim"], "meta": meta, "audio": old.get("audio")}, None, a)
        save(db)
    if a.emit or a.recompute:
        emit(db)
        return 0
    if not a.host:
        sys.exit("fingerprint: needs --host <device address> (or AUTOMATRIX_HOST)")
    dev = Device(a.host)
    info, effects, fxdata = dev.get("/json/info"), dev.get("/json/effects"), dev.get("/json/fxdata")
    palettes, prev = dev.get("/json/palettes"), dev.get("/json/state")
    w, h = info["leds"]["matrix"]["w"], info["leds"]["matrix"]["h"]
    if db["firmware"] and db["firmware"] != info["ver"] and not a.redo:
        sys.exit(f"fingerprint: the JSON is from WLED {db['firmware']}, the device runs {info['ver']}; use --redo")
    db["firmware"], db["matrix"] = info["ver"], [w, h]
    every = pool(effects, fxdata)
    cand = [e for e in every if e["audio"] == a.audio]
    todo = [e for e in cand if (not a.only or e["name"] in a.only) and (a.redo or e["name"] not in db["effects"])]
    if a.limit:
        todo = todo[:a.limit]
    print(f"WLED {info['ver']}, {w}x{h}: {len(effects)} effects, {len(cand)} {'audio-reactive ' if a.audio else ''}candidates, {len(todo)} to measure")

    def stop(*_):
        raise KeyboardInterrupt
    for s in ("SIGTERM", "SIGBREAK"):
        if hasattr(signal, s):
            signal.signal(getattr(signal, s), stop)
    t0 = time.time()
    try:
        dev.live()
        dev.post({"on": True, "bri": BRI, "transition": 0, "mainseg": 0, "seg": [
            {"id": 0, "start": 0, "stop": w, "startY": 0, "stopY": h, "grp": 1, "spc": 0, "of": 0, "on": True, "frz": False,
             "bri": 255, "bm": 0, "sel": True, "rev": False, "mi": False, "rY": False, "mY": False, "tp": False, "set": 0, "n": ""},
            {"id": 1, "stop": 0}]})
        for i, e in enumerate(todo):
            r = run_effect(dev, e, palettes, a)
            db["effects"][e["name"]] = r
            save(db)
            left = (time.time() - t0) / (i + 1) * (len(todo) - i - 1)
            for k, s in enumerate(r["sets"]):
                print("[%3d/%d] %-20s %-2s set %d  bri %.2f lit %.2f rate %5.2f blob %.2f obey %.2f  %5.0f mA  %s%s" % (
                    i + 1, len(todo), e["name"], e["dim"], k, s["bri"], s["lit"], s["rate"], s["blob"], s["obey"],
                    55 * w * h * s["eq"], "few frames  " if s.get("few") else "", "(%d min left)" % (left / 60 + 1) if k else ""), flush=True)
            if r.get("skip"):
                print("          left out: " + r["skip"], flush=True)
    except KeyboardInterrupt:
        print("interrupted")
    finally:
        dev.close()
        restore(dev, prev)
    # keep the file in the device's effect order
    order = {e["name"]: k for k, e in enumerate(every)}
    db["effects"] = dict(sorted(db["effects"].items(), key=lambda kv: order.get(kv[0], 1e9)))
    save(db)
    if dev.drops:
        print(f"the live stream was re-opened {dev.drops} time(s)")
    print(f"{sum(n in db['effects'] for n in order)} of {len(every)} candidates measured -> {os.path.relpath(DATA, ROOT)}")
    emit(db)
    return 0


if __name__ == "__main__":
    sys.exit(main())
