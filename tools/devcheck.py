#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""Check that a WLED device offers everything Automatrix relies on.

    python tools/devcheck.py --host <device-ip>            # read-only
    python tools/devcheck.py --host <device-ip> --write    # plus a round trip that cleans up after itself

AUTOMATRIX_HOST can be set instead of --host. Prints one line per check; exit code 0 or 1.

--write uploads a small test picture, adds a preset for it, shows it, compares the live view with the
picture, writes the current LED settings back unchanged, then removes the preset and the picture, shows
what was showing before, and checks that files and presets are as they were. While it runs, a copy of
presets.json is kept in the temporary directory; it is deleted when everything was restored.
It refuses to run when the panel shows hand-set pixels that no preset holds, because those would be lost.
Close other pages that show the live view: the firmware serves one viewer at a time.
"""
import argparse, io, json, math, os, sys, tempfile, time
from urllib.parse import quote

import requests
import websocket

FILE, NAME = "am_check.gif", "Automatrix check"
BLOCK, NEED_BLOCKS = 4096, 10
TOLERANCE = 8                   # mA between the firmware's estimate and ours
COLOR_TOLERANCE = 3             # per channel, live view against the picture


class Failed(Exception):
    """A step failed in a way that makes the following steps pointless."""


class Device:
    def __init__(self, host):
        self.host = host
        self.http = requests.Session()
        self.http.trust_env = False
        self.sock = None

    def request(self, method, path, **kw):
        # The ESP32 web server is easily overrun: one request at a time, a pause, retries for reading.
        tries = 3 if method == "GET" else 1
        for n in range(tries):
            try:
                time.sleep(0.05 + n * 0.5)
                r = self.http.request(method, f"http://{self.host}{path}", timeout=20, **kw)
                if r.status_code < 500 or n == tries - 1:
                    return r
            except requests.RequestException:
                if n == tries - 1:
                    raise

    def json(self, path):
        r = self.request("GET", path)
        r.raise_for_status()
        return json.loads(r.content)

    def post(self, body, path="/json/state"):
        r = self.request("POST", path, data=json.dumps(body).encode("utf-8"),
                         headers={"Content-Type": "application/json"})
        r.raise_for_status()

    def upload(self, name, data):
        r = self.request("POST", "/upload", files={"data": ("/" + name, data)})
        if not r.ok:
            raise Failed(f"upload of {name}: HTTP {r.status_code}")

    def files(self):
        return {f["name"].lstrip("/"): f.get("size") for f in self.json("/edit?list=/") if f.get("type") != "dir"}

    def delete(self, name):
        return self.request("GET", f"/edit?func=delete&path={quote('/' + name)}").ok

    def frame(self, timeout=6.0):
        """A live view frame received after this call -> (header, rgb bytes)."""
        end, asked = time.time() + timeout, 0
        if self.sock is None:
            self.sock = websocket.create_connection(f"ws://{self.host}/ws", timeout=10)
        else:
            # Throw away what arrived in the meantime.
            stop = time.time() + 1
            try:
                self.sock.settimeout(0.02)
                while time.time() < stop:
                    self.sock.recv()
            except websocket.WebSocketTimeoutException:
                pass
        while time.time() < end:
            if time.time() - asked > 2:
                self.sock.settimeout(5)
                self.sock.send('{"lv":true}')
                asked = time.time()
            self.sock.settimeout(1)
            try:
                v = self.sock.recv()
            except websocket.WebSocketTimeoutException:
                continue
            if isinstance(v, bytes) and v[:1] == b"L":
                n = 4 if v[1] == 2 else 2
                return v[:n], v[n:]
        return None

    def rate(self, seconds=2.0):
        """Live view frames per second."""
        t0, n = time.time(), 0
        self.sock.settimeout(1)
        while time.time() - t0 < seconds:
            try:
                n += isinstance(self.sock.recv(), bytes)
            except websocket.WebSocketTimeoutException:
                pass
        return n / (time.time() - t0)

    def close(self):
        if self.sock is not None:
            try:
                self.sock.close()
            except (OSError, websocket.WebSocketException):
                pass
            self.sock = None


def estimate(rgb, state, info, cfg):
    """The current estimate of docs/DEVELOPMENT.md, in mA."""
    gamma = cfg["light"]["gc"]["col"]
    lut = [math.floor(255 * (v / 255) ** gamma + .5) if gamma > 1.05 else v for v in range(256)]
    ledma = ((cfg["hw"]["led"].get("ins") or [{}])[0].get("ledma")) or 55
    bri = state["bri"] if state["on"] else 0
    return 120 + info["leds"]["count"] + bri / 255 * ledma / 765 * sum(lut[v] for v in rgb)


def test_picture():
    """A 16x16 picture without any symmetry, in 16 colours. -> (GIF bytes, RGB bytes)"""
    from PIL import Image
    colors = [(0, 0, 0), (160, 0, 0), (0, 160, 0), (0, 0, 160), (90, 90, 90), (150, 120, 0), (0, 120, 150), (120, 0, 130)]
    colors += [tuple(v // 2 for v in c[::-1]) for c in colors]
    cells = bytes((x * 3 + y * 5 + x * y // 4) % 16 if (x + y) % 3 else 0 for y in range(16) for x in range(16))
    im = Image.frombytes("P", (16, 16), cells)
    im.putpalette([v for c in colors for v in c])
    out = io.BytesIO()
    im.save(out, "GIF")
    return out.getvalue(), bytes(v for c in cells for v in colors[c])


def differences(a, b, path=""):
    """Paths of the leaves in which two JSON values differ, with the value in `a`."""
    if isinstance(a, dict) and isinstance(b, dict):
        return [d for k in {**a, **b} for d in differences(a.get(k), b.get(k), f"{path}.{k}".lstrip("."))]
    return [] if a == b else [(path, a)]


class Run:
    def __init__(self, host):
        self.d = Device(host)
        self.bad = 0

    def check(self, name, ok, note=""):
        self.bad += not ok
        print(("ok    " if ok else "FAIL  ") + name + (f": {note}" if note != "" else ""), flush=True)
        return ok

    def note(self, name, text):
        print(f"note  {name}: {text}", flush=True)

    # ---- read-only ----
    def read(self):
        d = self.d
        si = d.json("/json")
        self.info, self.state = info, state = si["info"], si["state"]
        self.effects = si.get("effects") or []
        ver, m = str(info.get("ver", "")), info["leds"].get("matrix")
        major = ver.split(".")[0]
        self.check("firmware is WLED 16 or later", major.isdigit() and int(major) >= 16, ver)
        self.check("2D matrix is set up", bool(m))
        self.check("matrix is 16x16", m == {"w": 16, "h": 16}, f"{m['w']}x{m['h']}" if m else "none")
        self.check("Image effect present", "Image" in self.effects, f"{len(self.effects)} effects")
        fxdata = d.json("/json/fxdata")
        self.check("effect metadata readable", len(fxdata) == len(self.effects), f"{len(fxdata)} entries")
        limit = info["leds"].get("maxpwr") or 0
        self.check("current limiter is on", limit > 0, f"{limit} mA")
        total, used = (round(info["fs"][k] * 1000 / BLOCK) for k in "tu")
        self.free = total - used
        self.check("free storage", self.free >= NEED_BLOCKS, f"{self.free} of {total} blocks")
        self.cfg = d.json("/json/cfg")
        self.check("config readable", "led" in self.cfg.get("hw", {}) and "gc" in self.cfg.get("light", {}))
        files, presets = d.files(), d.json("/presets.json")
        self.check("file list and presets readable", isinstance(presets, dict),
                   f"{len(files)} files, {sum(1 for k, p in presets.items() if k != '0' and p)} presets")
        f = d.frame()
        size = m["w"] * m["h"] * 3 if m else 0
        good = bool(f and m) and f[0] == bytes([76, 2, m["w"], m["h"]]) and len(f[1]) == size
        self.check("live view", good, f"header {list(f[0])}, {len(f[1])} colour bytes" if f else "no frame arrived")
        if good:
            self.note("live view rate", f"{d.rate():.0f} frames per second")
            self.power("current estimate matches the formula")
        r = d.request("GET", "/automatrix.htm")
        body = r.content if r.ok else b""
        if b"Automatrix" in body:
            self.note("/automatrix.htm", f"installed, {len(body):,} bytes unpacked")
        else:
            self.note("/automatrix.htm", "not installed")

    def power(self, name):
        """Compare info.leds.pwr with the formula; the frames before and after it must agree."""
        d, best = self.d, None
        for _ in range(6):
            a = d.frame()
            info, state = d.json("/json/info"), d.json("/json/state")
            b = d.frame()
            if not a or not b:
                break
            pwr, limit = info["leds"]["pwr"], info["leds"].get("maxpwr") or 0
            est = [estimate(f[1], state, info, self.cfg) for f in (a, b)]
            if not limit:
                self.note(name, "skipped, the limiter is off")
                return
            if pwr >= limit * .98 or max(est) >= limit * .98:
                best = best or ("pegged", limit)
                continue
            off = max(min(est) - pwr, pwr - max(est), 0)
            steady = max(est) - min(est) <= 40
            text = f"device {pwr} mA, formula " + "-".join(str(e) for e in sorted({round(min(est)), round(max(est))})) + " mA"
            if steady and off <= TOLERANCE:
                self.check(name, True, text)
                return
            best = (off, text, steady)
        if best is None:
            self.check(name, False, "no live view frames")
        elif best[0] == "pegged":
            self.note(name, f"skipped, the picture is held at the limit of {best[1]} mA")
        elif not best[2]:
            self.note(name, f"skipped, the picture changes too fast ({best[1]})")
        else:
            self.check(name, False, best[1])

    # ---- round trip ----
    def write(self):
        d = self.d
        state = d.json("/json/state")
        if self.bad:
            raise Failed("not writing to a device that failed a check above")
        if state["ps"] <= 0 and state["pl"] <= 0 and any(s.get("frz") for s in state["seg"]):
            raise Failed("the panel shows hand-set pixels that no preset holds; show a preset first")
        raw = d.request("GET", "/presets.json")
        raw.raise_for_status()
        raw, presets = raw.content, json.loads(raw.content)
        files = d.files()
        if FILE in files or any(isinstance(p, dict) and p.get("n") == NAME for p in presets.values()):
            raise Failed(f"left over from an earlier run: delete {FILE} and the preset '{NAME}' first")
        copy = os.path.join(tempfile.gettempdir(), f"am_check_presets_{int(time.time())}.json")
        with open(copy, "wb") as f:
            f.write(raw)
        ours = None
        try:
            pid = next(i for i in range(1, 251) if not presets.get(str(i)))
            ours = {**presets, str(pid): self.preset()}
            self.trip(pid, ours)
        except (Failed, requests.RequestException, websocket.WebSocketException, OSError, KeyError, ValueError) as e:
            self.check("round trip", False, f"{type(e).__name__}: {e}")
        finally:
            restored = self.restore(state, raw, presets, ours, files)
            if restored:
                os.remove(copy)
            else:
                print(f"      The presets from before are in {copy}", flush=True)

    def preset(self):
        self.gif, self.rgb = test_picture()
        led = estimate(self.rgb, {"on": True, "bri": 255}, self.info, self.cfg) - 120 - self.info["leds"]["count"]
        room = self.info["leds"]["maxpwr"] * .8 - 120 - self.info["leds"]["count"]
        self.bri = max(1, min(255, int(255 * room / led)))
        seg = {"id": 0, "start": 0, "stop": 16, "startY": 0, "stopY": 16, "grp": 1, "spc": 0, "of": 0, "on": True,
               "frz": False, "bri": 255, "cct": 127, "set": 0, "n": FILE, "col": [[0, 0, 0]] * 3,
               "fx": self.effects.index("Image"), "sx": 128, "ix": 0, "pal": 0, "c1": 128, "c2": 128, "c3": 16,
               "sel": True, "rev": False, "mi": False, "rY": False, "mY": False, "tp": False, "o1": False,
               "o2": False, "o3": False, "si": 0, "m12": 0, "bm": 0}
        pad = [{"stop": 0}] * (self.info["leds"].get("maxseg", 16) - 1)
        return {"on": True, "bri": self.bri, "transition": 0, "mainseg": 0, "seg": [seg] + pad, "n": NAME}

    def trip(self, pid, ours):
        d = self.d
        d.upload(FILE, self.gif)
        back = d.request("GET", "/" + FILE)
        if not self.check("picture arrives intact", back.ok and back.content == self.gif, f"{len(self.gif)} bytes"):
            raise Failed("stopped before touching the presets")
        d.upload("presets.json", json.dumps(ours, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
        time.sleep(0.5)
        self.check("presets.json written as a whole", d.json("/presets.json") == ours, f"test preset {pid}")
        d.post({"ps": pid})
        end = time.time() + 4
        while d.json("/json/state")["ps"] != pid and time.time() < end:
            time.sleep(0.2)
        s = d.json("/json/state")
        self.check("preset applies", s["ps"] == pid and s["bri"] == self.bri and s["seg"][0].get("n") == FILE,
                   f"ps {s['ps']}, brightness {s['bri']}")
        end, worst = time.time() + 4, 999
        while worst > COLOR_TOLERANCE and time.time() < end:
            f = d.frame()
            if f and len(f[1]) == len(self.rgb):
                worst = min(worst, max(abs(a - b) for a, b in zip(f[1], self.rgb)))
        self.check("live view shows the picture's colours in row-major order", worst <= COLOR_TOLERANCE,
                   f"largest difference {worst}" if worst < 999 else "no frame arrived")
        self.power("current estimate for the test picture")
        self.config()

    def config(self):
        """Write the plain values of hw.led back unchanged: nothing in the config may move."""
        d, before = self.d, self.d.json("/json/cfg")
        led = {k: v for k, v in before["hw"]["led"].items() if not isinstance(v, (dict, list))}
        d.post({"hw": {"led": led}}, "/json/cfg")
        time.sleep(1.2)
        moved = differences(before, d.json("/json/cfg"))
        self.check("a config write that echoes hw.led changes nothing", not moved,
                   ", ".join(p for p, _ in moved) or f"fps {before['hw']['led'].get('fps')}")
        if moved:
            fix = {"hw": {"led": led}}
            for path, was in moved:
                *parents, last = path.split(".")
                o = fix
                for k in parents:
                    o = o.setdefault(k, {})
                o[last] = was
            d.post(fix, "/json/cfg")
            time.sleep(1.2)
            left = differences(before, d.json("/json/cfg"))
            self.check("config put back", not left, ", ".join(p for p, _ in left))

    def attempt(self, name, fn):
        """Clean-up steps are tried several times: leaving the test data behind is worse than waiting."""
        for n in range(4):
            try:
                time.sleep(n)
                if fn() is not False:
                    return True
                err = "the device refused"
            except (Failed, requests.RequestException, ValueError, KeyError) as e:
                err = str(e)
        self.check(name, False, err)
        return False

    def restore(self, state, raw, presets, ours, files):
        d = self.d

        def put_presets():
            now = d.json("/presets.json")
            if now == presets:
                return
            data = raw
            if now != ours:
                # Somebody else changed the presets meanwhile: only take ours out.
                data = json.dumps({k: p for k, p in now.items() if not (isinstance(p, dict) and p.get("n") == NAME)},
                                  ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            d.upload("presets.json", data)
            time.sleep(0.5)

        def put_state():
            back = state["pl"] if state["pl"] > 0 else state["ps"]
            if back > 0:
                d.post({"ps": back})
                end = time.time() + 4
                while time.time() < end:
                    s = d.json("/json/state")
                    if back in (s["pl"], s["ps"]):
                        break
                    time.sleep(0.2)
            else:
                ids = {s["id"] for s in state["seg"]}
                extra = [{"id": s["id"], "stop": 0} for s in d.json("/json/state")["seg"] if s["id"] not in ids]
                d.post({"seg": state["seg"] + extra})
            # Only what still differs; brightness first, because setting it switches the light on.
            for k in ("transition", "bri", "on"):
                if d.json("/json/state")[k] != state[k]:
                    d.post({k: state[k]})
            time.sleep(0.3)

        def drop_file():
            return FILE not in d.files() or d.delete(FILE)

        ok = self.attempt("restore the presets", put_presets)
        ok &= self.attempt("restore what was showing", put_state)
        ok &= self.attempt("delete the test picture", drop_file)
        try:
            s, now, left = d.json("/json/state"), d.json("/presets.json"), d.files()
            same = s["pl"] == state["pl"] and s["on"] == state["on"]
            if state["pl"] <= 0:
                # A playlist starts over, so its current entry and brightness may differ.
                same = same and s["bri"] == state["bri"] and s["ps"] == state["ps"] and \
                    (state["ps"] > 0 or s["seg"] == state["seg"])
            ok &= self.check("the panel shows what it showed before", same, f"preset {s['ps']}, playlist {s['pl']}")
            ok &= self.check("presets are as before", now == presets)
            # The config file may be written anew with the same content, and the firmware then copies the
            # config from before into its own backup file.
            plain = lambda f: {k: v for k, v in f.items() if k not in ("cfg.json", "bkp.cfg.json")}
            ok &= self.check("files are as before", plain(left) == plain(files) and set(left) == set(files), f"{len(left)} files")
        except (requests.RequestException, ValueError, KeyError) as e:
            ok = self.check("compare with the state before", False, e)
        return ok


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--host", default=os.environ.get("AUTOMATRIX_HOST"), help="device address (or set AUTOMATRIX_HOST)")
    ap.add_argument("--write", action="store_true", help="also do the round trip that writes to the device")
    a = ap.parse_args()
    if not a.host:
        sys.exit("devcheck: --host <device address> (or AUTOMATRIX_HOST) is required")
    run = Run(a.host)
    try:
        run.read()
        if a.write:
            run.write()
    except (Failed, requests.RequestException, websocket.WebSocketException, OSError, KeyError, ValueError) as e:
        run.check("device check", False, f"{type(e).__name__}: {e}")
    finally:
        run.d.close()
    print(f"{run.bad} check(s) failed" if run.bad else "all checks passed")
    return 1 if run.bad else 0


if __name__ == "__main__":
    sys.exit(main())
