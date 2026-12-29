#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""Exercise every interface of tools/mock_wled.py. Prints one line per check; exit code 0 or 1.

    python tests/test_mock.py
"""
import io, json, os, re, sys, tempfile, time, traceback

import requests
import websocket
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e_lib import Mock  # noqa: E402

results = []


def check(name, good, note=""):
    results.append(bool(good))
    print(("ok    " if good else "FAIL  ") + name + (f"  [{note}]" if note != "" else ""), flush=True)


class Socket:
    def __init__(self, m):
        self.ws = websocket.create_connection(m.url.replace("http", "ws") + "/ws", timeout=5)

    def send(self, o):
        self.ws.send(json.dumps(o))

    def next(self, want, timeout=3.0):
        """Next message for which want(message) is true; None after the timeout. JSON is parsed."""
        end = time.time() + timeout
        while time.time() < end:
            self.ws.settimeout(max(0.01, end - time.time()))
            try:
                v = self.ws.recv()
            except websocket.WebSocketTimeoutException:
                return None
            v = v if isinstance(v, bytes) else json.loads(v)
            if want(v):
                return v

    def frame(self, timeout=2.0):
        return self.next(lambda v: isinstance(v, bytes), timeout)

    def fresh_frame(self):
        """A frame that was drawn after this call."""
        self.drain()
        return self.frame()

    def drain(self):
        while self.next(lambda v: True, 0.02) is not None:
            pass

    def si(self, want=lambda s: True, timeout=3.0):
        return self.next(lambda v: isinstance(v, dict) and "state" in v and want(v["state"]), timeout)


def wait(fn, timeout=3.0):
    end = time.time() + timeout
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(0.03)
    return fn()


def gif(size, *colors):
    ims = [Image.new("RGB", (size, size), c) for c in colors]
    out = io.BytesIO()
    ims[0].save(out, "GIF", save_all=True, append_images=ims[1:], duration=200, loop=0)
    return out.getvalue()


def run(m):
    get = lambda p, **k: m.http.get(m.url + p, timeout=5, **k)
    js = lambda p: get(p).json()
    post = lambda o, p="/json/state": m.http.post(m.url + p, data=json.dumps(o), timeout=5)
    state = lambda: js("/json/state")
    seg = lambda i=0: next((s for s in state()["seg"] if s["id"] == i), None)
    upload = lambda name, data: m.http.post(m.url + "/upload", files={"data": ("/" + name, data)}, timeout=5)
    plain = {"on": True, "bri": 255, "seg": [{"id": 0, "start": 0, "stop": 16, "startY": 0, "stopY": 16, "fx": 0,
             "frz": False, "bri": 255, "bm": 0, "n": "", "col": [[0, 0, 0], [0, 0, 0], [0, 0, 0]]}, {"id": 1, "stop": 0}]}

    # ---- reading ----
    si = js("/json/si")
    everything = js("/json")
    check("GET /json, /json/si, /json/state, /json/info", set(everything) == {"state", "info", "effects", "palettes"}
          and set(si) == {"state", "info"} and state()["ps"] == 1 and js("/json/info")["ver"] == "16.0.1")
    fx, fxdata, pals = js("/json/effects"), js("/json/fxdata"), js("/json/palettes")
    check("GET effects, fxdata, palettes", len(fx) == len(fxdata) == si["info"]["fxcount"] and
          len(pals) == si["info"]["palcount"] and "Image" in fx, f"{len(fx)} effects, {len(pals)} palettes")
    check("fixture metadata has no labels", all(set(re.sub(r"[;,!]", "", ";".join(x.split(";")[:3]))) == set() for x in fxdata))
    pages = [js(f"/json/palx?page={n}") for n in range(js("/json/palx")["m"] + 1)]
    check("GET /json/palx is paged", sum(len(p["p"]) for p in pages) == len(pals) and all(p["m"] == len(pages) - 1 for p in pages))
    check("GET /json/cfg", js("/json/cfg")["hw"]["led"]["maxpwr"] == 850)
    p = js("/presets.json")
    check("GET /presets.json has the demo presets", p["1"]["seg"][0]["n"] == "demo.gif" and "playlist" in p["3"])
    img = Image.open(io.BytesIO(get("/demo.gif").content))
    check("demo.gif is a 16x16 animation", img.size == (16, 16) and img.n_frames == 2)
    check("stock pages", all("Placeholder" in get(u).text for u in ("/", "/pixelforge.htm", "/cpal.htm", "/edit")))
    check("missing file is a 404", get("/nothing.gif").status_code == 404)
    r = m.http.options(m.url + "/json/state")
    check("CORS headers and preflight", r.status_code == 200 and r.headers["Access-Control-Allow-Origin"] == "*"
          and get("/json/info").headers["Access-Control-Allow-Origin"] == "*"
          and get("/nothing.gif").headers["Access-Control-Allow-Origin"] == "*")

    # ---- state ----
    check("POST without v answers success", post({"bri": 100}).json() == {"success": True} and state()["bri"] == 100)
    check("POST with v answers the state", post({"bri": 90, "v": True}).json()["bri"] == 90)
    check("brightness alone keeps ps", state()["ps"] == 1)
    post({"bri": 0})
    off = state()
    post({"bri": 90})
    check("bri 0 turns off and keeps the level", not off["on"] and off["bri"] == 90 and state()["on"])
    post({"on": "t"})
    check("on: 't' toggles", not state()["on"])
    post({"on": True, "transition": 7})
    check("transition", state()["transition"] == 7)
    post(plain)
    s = state()
    check("seg array; stop 0 deletes a segment; ps becomes -1", len(s["seg"]) == 1 and s["ps"] == -1)
    want = {"fx": 5, "sx": 1, "ix": 2, "c1": 3, "c2": 4, "c3": 5, "o1": True, "o2": True, "o3": True, "pal": 6, "bri": 7,
            "bm": 8, "n": "x", "on": True, "start": 2, "stop": 9, "startY": 1, "stopY": 5}
    post({"seg": {"id": 0, **want, "col": [[1, 2, 3], "0A0B0C"]}})
    s = seg()
    check("seg object: every field", all(s[k] == v for k, v in want.items()) and s["col"][:2] == [[1, 2, 3], [10, 11, 12]])
    post({"seg": {"sx": "~10", "c3": 99, "fx": 9999}})
    check("relative numbers, clamping, unknown effect ignored", seg()["sx"] == 11 and seg()["c3"] == 31 and seg()["fx"] == 5)
    post({"seg": [{"id": 1, "start": 0, "stop": 16, "startY": 0, "stopY": 16, "fx": 0}]})
    check("adding a segment", len(state()["seg"]) == 2)
    check("invalid JSON is a 400", m.http.post(m.url + "/json/state", data="{oops").status_code == 400)

    # ---- pixels and live stream ----
    a = Socket(m)
    check("WebSocket greets with state and info", a.si() is not None)
    post(plain)
    a.send({"lv": True})
    f = a.frame()
    check("live frame format", f[:4] == bytes([76, 2, 16, 16]) and len(f) == 4 + 768)
    post({"seg": {"id": 0, "fx": 1}})
    post({"seg": {"id": 0, "fx": 0}})
    post({"seg": {"id": 0, "i": [0, "FF0000"]}})
    time.sleep(0.2)
    check("pixels sent right after an effect change are cleared", not any(a.fresh_frame()[4:]))
    post({"seg": {"id": 0, "i": [0, "FF0000", "00FF00", 17, [1, 2, 3], 20, 23, "0000FF", 255, "808080"]}})
    f = a.fresh_frame()[4:]
    at = lambda f, i: tuple(f[i * 3:i * 3 + 3])
    check("pixel forms: run, [r,g,b], range", [at(f, i) for i in (0, 1, 2, 17, 19, 20, 22, 23, 255)] ==
          [(255, 0, 0), (0, 255, 0), (0, 0, 0), (1, 2, 3), (0, 0, 0), (0, 0, 255), (0, 0, 255), (0, 0, 0), (128,) * 3])
    check("pixel writes freeze the segment", seg()["frz"])
    post({"bri": 10})
    check("live colours ignore the global brightness", at(a.fresh_frame()[4:], 255) == (128,) * 3)
    r = post({"seg": {"id": 0, "i": [0] + ["FFFFFF"] * 129}})
    check("more than 128 colours are rejected", r.status_code == 400 and at(a.fresh_frame()[4:], 5) == (0, 0, 0))
    post({"seg": {"id": 0, "frz": False, "col": [[9, 8, 7]]}})
    check("unfreezing shows the effect again", at(a.fresh_frame()[4:], 0) == (9, 8, 7))
    t0, n = time.time(), 0
    while time.time() - t0 < 2:
        n += a.frame() is not None
    check("about 14 frames per second", 24 <= n <= 32, f"{n / 2:.1f}")
    b = Socket(m)
    b.send({"lv": True})
    got = b.frame() is not None
    a.drain()
    check("a second live client takes the stream away", got and a.frame(0.5) is None and b.frame() is not None)
    b.send({"lv": False})
    time.sleep(0.1)
    b.drain()
    check("lv false stops the stream", b.frame(0.4) is None)
    a.send({"v": True})
    check("ws v answers state and info; info.ws counts sockets", a.si()["info"]["ws"] == 2)
    b.send({"bri": 77})
    check("ws change is broadcast to the other socket", a.si(lambda s: s["bri"] == 77) is not None)
    post({"bri": 78})
    check("http change is broadcast", b.si(lambda s: s["bri"] == 78) is not None)
    b.ws.close()

    # ---- power ----
    white = lambda n, c: {"seg": {"id": 0, "frz": False, "col": [[0, 0, 0]], "i": [0, 256, "000000"] + ([0, n, c] if n else [])}}
    for n, c, bri, mA in ((0, "000000", 255, 376), (4, "FFFFFF", 255, 596), (8, "FFFFFF", 255, 816), (8, "FF0000", 255, 522),
                          (8, "FFFFFF", 128, 595), (16, "808080", 255, 569), (256, "282828", 255, 596), (64, "FFFFFF", 255, 850)):
        post({"bri": bri, **white(n, c)})
        got = js("/json/info")["leds"]["pwr"]
        check(f"power estimate {n} x {c} @{bri}", abs(got - mA) <= 4, f"{got}, measured {mA}")

    # ---- layers ----
    layer = lambda c, bm, bri=255: {"id": 1, "start": 0, "stop": 16, "startY": 0, "stopY": 16, "fx": 0, "bm": bm, "bri": bri, "col": [c]}
    post(plain)
    a.send({"lv": True})
    under, over, seen = [100, 200, 40], [200, 100, 0], []
    for bm in range(17):
        post({"seg": [{"id": 0, "col": [under]}, layer(over, bm)]})
        seen.append(at(a.fresh_frame()[4:], 0))
    exact = {0: (200, 100, 0), 1: (100, 200, 40), 2: (255, 255, 40), 3: (0, 100, 40), 4: (100, 100, 40), 5: (150, 150, 20),
             6: (78, 78, 0), 8: (200, 200, 40), 9: (100, 100, 0), 10: (222, 222, 40), 16: (200, 100, 0)}
    check("17 blend modes", all(seen[k] == v for k, v in exact.items()), " ".join("/".join(map(str, c)) for c in seen))
    post({"seg": [{"id": 0, "col": [[0, 0, 0]]}, layer([200, 100, 0], 0, 128)]})
    check("segment brightness scales the layer", at(a.fresh_frame()[4:], 0) == (100, 50, 0))
    post({"seg": layer([0, 0, 0], 16) | {"bri": 255}})
    post({"seg": {"id": 0, "col": [[5, 6, 7]]}})
    check("stencil lets black through", at(a.fresh_frame()[4:], 0) == (5, 6, 7))
    post(plain)
    post({"seg": {"id": 0, "start": 4, "stop": 8, "startY": 2, "stopY": 3, "col": [[50, 60, 70]]}})
    f = a.fresh_frame()[4:]
    check("segment geometry", [i for i in range(256) if any(at(f, i))] == [36, 37, 38, 39])

    # ---- effects ----
    post(plain)
    base = {"id": 0, "sx": 128, "ix": 128, "c1": 128, "c2": 128, "c3": 16, "o1": False, "o2": False, "o3": False, "pal": 0,
            "col": [[255, 0, 0], [0, 0, 255], [0, 255, 0]]}
    moved = 0
    for i in range(4, 8):
        post({"seg": {**base, "fx": i}})
        moved += a.fresh_frame() != (time.sleep(0.3), a.fresh_frame())[1]
    check("the four stand-in patterns move", moved == 4)
    base["sx"] = 0
    post({"seg": {**base, "fx": 6}})
    still, dead = a.fresh_frame(), []
    check("sx 0 stands still", a.fresh_frame() == still)
    for k, v in (("ix", 250), ("c1", 10), ("c2", 10), ("c3", 31), ("o2", True), ("o3", True), ("pal", 11), ("rev", True),
                 ("rY", True), ("mi", True), ("mY", True), ("tp", True), ("bri", 40), ("col", [[9, 9, 9]])):
        post({"seg": {"id": 0, k: v}})
        if a.fresh_frame() == still:
            dead.append(k)
        post({"seg": {**base, "rev": False, "rY": False, "mi": False, "mY": False, "tp": False, "bri": 255}})
        if a.fresh_frame() != still:
            dead.append(k + " (not undone)")
    check("every parameter changes the picture", not dead, " ".join(dead))
    a.drain()
    for i in range(len(fx)):
        post({"seg": {"id": 0, "fx": i, "pal": i % len(pals), "tp": i % 2 == 0}})
        m.state()
    check("all effects and palettes draw without an error", a.frame() is not None and not m.output)

    # ---- files ----
    pic = gif(16, (255, 0, 0), (0, 0, 255))
    used = js("/json/info")["fs"]["u"]
    names = lambda: {f["name"]: f["size"] for f in js("/edit?list=/")}
    r = upload("two words \u56fe.gif", pic)
    check("upload", r.status_code == 200, r.text)
    check("list", names().get("two words \u56fe.gif") == len(pic) and js("/edit?list=/")[0]["type"] == "file")
    check("fetch", m.file("two words \u56fe.gif") == pic)
    check("a small file takes no block", len(pic) <= 500 and js("/json/info")["fs"]["u"] == used, f"{len(pic)} bytes")
    upload("big.bin", b"x" * 4097)
    check("a larger file takes whole blocks", js("/json/info")["fs"]["u"] in (used + 8, used + 9))
    post({"seg": {**base, "fx": fx.index("Image"), "n": "two words \u56fe.gif", "pal": 0, "sx": 128}})
    seen = {at(a.fresh_frame()[4:], 100)}
    for _ in range(12):
        seen.add(at(a.frame()[4:], 100))
    check("the Image effect plays the GIF", {(255, 0, 0), (0, 0, 255)} == seen)
    green = gif(16, (0, 255, 0), (0, 255, 0))
    check("a picture on screen can be overwritten", upload("two words \u56fe.gif", green).status_code == 200
          and m.file("two words \u56fe.gif") == green)
    seen = {at(a.fresh_frame()[4:], 100)} | {at(a.frame()[4:], 100) for _ in range(6)}
    check("the panel keeps playing the old picture", (0, 255, 0) not in seen, str(seen))
    post({"seg": {"id": 0, "n": "two words \u56fe.gif"}})
    check("naming the same file again changes nothing", at(a.fresh_frame()[4:], 100) != (0, 255, 0))
    post({"seg": {"id": 0, "fx": 0}})
    post({"seg": {"id": 0, "fx": fx.index("Image")}})
    check("the new picture shows once the effect starts again", at(a.fresh_frame()[4:], 100) == (0, 255, 0))
    r = get("/edit", params={"func": "delete", "path": "/two words \u56fe.gif"})
    check("a picture on screen cannot be deleted", r.status_code == 500 and r.text == "Delete failed"
          and "two words \u56fe.gif" in m.files(), f"{r.status_code} {r.text}")
    post({"seg": {"id": 0, "fx": 0}})
    for n in ("two words \u56fe.gif", "big.bin"):
        get("/edit", params={"func": "delete", "path": "/" + n})
    check("delete", not {"two words \u56fe.gif", "big.bin"} & set(names()) and get("/big.bin").status_code == 404)
    check("deleting a missing file fails", get("/edit?func=delete&path=/big.bin").status_code == 500)
    post({"seg": {"id": 0, "fx": fx.index("Image")}})
    check("the Image effect without its file is black", not any(a.fresh_frame()[4:]))

    # ---- presets ----
    pmt = js("/json/info")["fs"]["pmt"]
    post({"seg": {"id": 0, "fx": 7, "n": ""}, "bri": 55})
    post({"psave": 9, "n": "Nine", "ib": True, "sb": True})
    p = wait(lambda: js("/presets.json").get("9"))
    check("psave with ib and sb", p and p["n"] == "Nine" and p["bri"] == 55 and p["seg"][0]["fx"] == 7 and p["seg"][0]["stop"] == 16
          and p["seg"][1] == {"stop": 0} and len(p["seg"]) == 32)
    check("pmt changes when presets.json is written", js("/json/info")["fs"]["pmt"] != pmt)
    post({"psave": 10, "n": "Ten"})
    p = wait(lambda: js("/presets.json").get("10"))
    check("psave without ib and sb", "bri" not in p and "stop" not in p["seg"][0])
    post({"psave": 11, "n": "Pixels", "o": True, "on": True, "seg": [{"id": 0, "i": [0, "010203"]}]})
    p = wait(lambda: js("/presets.json").get("11"))
    check("psave with o stores the request itself", p == {"n": "Pixels", "on": True, "seg": [{"id": 0, "i": [0, "010203"]}]}, p)
    post({"ps": 2})
    check("loading a preset", wait(lambda: state()["ps"] == 2) and seg()["fx"] == fx.index("Plasma"))
    r = post({"ps": 9, "v": True}).json()
    check("the answer to ps comes before the preset is applied", r["ps"] == 2)
    check("... and then it is", wait(lambda: state()["ps"] == 9) and state()["bri"] == 55 and seg()["fx"] == 7)
    post({"ps": 11})
    check("a preset that carries pixels", wait(lambda: state()["ps"] == 11) and at(a.fresh_frame()[4:], 0) == (1, 2, 3))
    post({"pdel": 9})
    check("pdel", wait(lambda: "9" not in js("/presets.json")))
    p = js("/presets.json")
    p["4"] = {**p["2"], "n": "Four", "bri": 33}
    p["5"] = {"n": "Quick", "on": True, "playlist": {"ps": [4, 2], "dur": [5, 5], "transition": 0, "repeat": 1, "end": 4}}
    check("presets.json as a whole", upload("presets.json", json.dumps(p)).ok and js("/presets.json") == p)
    post({"ps": 4})
    check("a preset from the uploaded file", wait(lambda: state()["ps"] == 4 and state()["bri"] == 33))
    post({"ps": 5})
    check("playlist starts with its first entry", wait(lambda: state()["pl"] == 5) and state()["ps"] == 4)
    post({"ps": 4})
    time.sleep(0.1)
    check("asking for the preset that is showing does not stop the playlist", state()["pl"] == 5)
    check("playlist advances", wait(lambda: state()["ps"] == 2, 1.5) and state()["pl"] == 5)
    check("playlist ends with its end preset", wait(lambda: state()["pl"] == -1, 1.5) and state()["ps"] == 4)
    post({"ps": 3})
    wait(lambda: state()["pl"] == 3)
    post({"ps": 2})
    check("another preset stops the playlist", wait(lambda: state()["pl"] == -1) and state()["ps"] == 2)

    # ---- config ----
    before = js("/json/cfg")
    m.http.post(m.url + "/json/cfg", json={"def": {"ps": 2}})
    c = js("/json/cfg")
    check("config quirk: fps falls back to 42", before["hw"]["led"]["fps"] == 80 and c["hw"]["led"]["fps"] == 42)
    c["hw"]["led"]["fps"], c["def"]["ps"] = 80, before["def"]["ps"]
    check("... and nothing else moves", c == before and js("/json/info")["leds"]["bootps"] == 2)
    m.http.post(m.url + "/json/cfg", json={"hw": {"led": {"fps": 80, "maxpwr": 1700}}})
    c = js("/json/cfg")
    check("deep merge with fps keeps it", c["hw"]["led"]["fps"] == 80 and c["hw"]["led"]["ins"] == before["hw"]["led"]["ins"]
          and js("/json/info")["leds"]["maxpwr"] == 1700)

    # ---- switches ----
    m.set(ver="0.15.0", maxpwr=500)
    i = js("/json/info")
    check("set ver and maxpwr", i["ver"] == "0.15.0" and i["leds"]["maxpwr"] == 500)
    m.set(fail_next="/upload")
    check("fail_next fails once", upload("a.gif", pic).status_code == 500 and "a.gif" not in names() and upload("a.gif", pic).ok)
    m.set(fail_next={"path": "/json/cfg", "status": 503, "times": 2})
    check("fail_next with status and times", [get("/json/cfg").status_code for _ in range(3)] == [503, 503, 200])
    whole = get("/json/fxdata").content
    m.set(fail_next={"path": "/json/fxdata", "cut": True})
    r = get("/json/fxdata")
    check("fail_next cuts an answer short once", r.status_code == 200 and 0 < len(r.content) < len(whole) and whole.startswith(r.content)
          and get("/json/fxdata").content == whole, len(r.content))
    m.set(free_blocks=1)
    i = js("/json/info")["fs"]
    r = [upload("b.gif", b"x" * 5000).status_code, upload("b.gif", b"x" * 4000).status_code, upload("c.gif", b"x" * 4000).status_code]
    check("full file system", i["t"] * 1000 // 4096 - i["u"] * 1000 // 4096 <= 1 and r == [500, 200, 500] and "c.gif" not in names(), r)
    m.set(free_blocks=None)
    m.set(no_effects=["Image"])
    check("missing effect", "Image" not in js("/json/effects"))
    m.set(live=True)
    check("external live data", js("/json/info")["live"] is True)
    m.set(matrix=False)
    i = js("/json/info")["leds"]
    check("no 2D set-up", "matrix" not in i and i["count"] == 256 and "stopY" not in seg() and a.fresh_frame()[:2] == bytes([76, 1]))
    m.set(matrix={"w": 8, "h": 32})
    check("another matrix size", js("/json/info")["leds"]["matrix"] == {"w": 8, "h": 32} and a.fresh_frame()[:4] == bytes([76, 2, 8, 32]))
    m.set(latency_ms=200)
    t0 = time.time()
    get("/json/info")
    m.set(latency_ms=0)
    check("latency", 0.18 <= time.time() - t0 < 1)
    m.set(drop_ws=1)
    was = js("/json/state")["bri"]
    a.drain()
    a.send({"bri": 9})
    # The switch itself is broadcast like any change, up to a second after it was set: that is no answer.
    # A word would be anything else, or a state with another brightness.
    word = a.next(lambda v: not isinstance(v, bytes) and ("state" not in v or v["state"]["bri"] != was), 0.4)
    lost = js("/json/state")["bri"] == was
    a.send({"bri": 11})
    check("drop_ws ignores the next change on a socket without a word, then it listens again",
          word is None and lost and a.next(lambda v: v == {"success": True}, 2) is not None
          and js("/json/state")["bri"] == 11 != was, word)
    m.set(offline_ms=700)
    try:
        get("/json/info")
        down = False
    except requests.RequestException:
        down = True
    try:
        while a.ws.recv():
            pass
        closed = True
    except (websocket.WebSocketException, OSError) as e:
        closed = not isinstance(e, websocket.WebSocketTimeoutException)
    time.sleep(0.8)
    check("outage: requests fail, sockets close, then it is back", down and closed and get("/json/info").ok)
    r = m.http.post(m.url + "/mock/set", json={"nonsense": 1})
    check("unknown switch is refused", r.status_code == 400)
    check("request log", any(e["path"] == "/upload" and e.get("file") == "a.gif" for e in m.log("/upload")))
    s = m.state()
    check("mock state", len(s["frame"]) == 8 * 32 * 6 and s["segments"] and s["files"]["a.gif"] == len(pic))
    m.reset()
    s = m.state()
    check("reset", s["state"]["ps"] == 1 and set(s["files"]) == {"cfg.json", "presets.json", "demo.gif"} and s["info"]["ver"] == "16.0.1"
          and s["cfg"]["hw"]["led"]["maxpwr"] == 850 and not s["log"])
    m.reset(fresh=True)
    s = m.state()
    check("reset to an empty device", s["presets"] == {"0": {}} and "demo.gif" not in s["files"] and s["state"]["ps"] == -1)
    check("the mock printed no error", not m.output, "".join(m.output[-15:]))


def main():
    with tempfile.TemporaryDirectory() as tmp:
        page = os.path.join(tmp, "p.htm")
        m = Mock(page=page, fresh=True)
        try:
            check("--fresh starts empty", m.presets() == {"0": {}})
            check("the page is missing until it is built", m.http.get(m.url + "/automatrix.htm").status_code == 404)
            for text in ("one", "two"):
                with open(page, "w", encoding="utf-8") as f:
                    f.write(text)
            check("the page is read from disk every time", m.http.get(m.url + "/automatrix.htm").text == "two")
        finally:
            m.close()
    m = Mock()
    try:
        run(m)
    except Exception:
        traceback.print_exc()
        print("".join(m.output[-30:]))
        results.append(False)
    finally:
        m.close()
    bad = results.count(False)
    print(f"{len(results) - bad}/{len(results)} passed" + (f", {bad} FAILED" if bad else ""))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
