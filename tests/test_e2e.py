#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""End-to-end tests: the built page in a headless browser against the mock device.

    python tests/test_e2e.py                  build the page, run everything
    python tests/test_e2e.py presets try      only tests whose name contains one of the words
    python tests/test_e2e.py --page FILE      test this built page instead of building one

Every test gets its own mock device on a free port and its own browser profile. A test also fails when
the page throws an uncaught exception or writes to console.error. Exit code 0 or 1.
"""
import base64, contextlib, copy, io, json, mimetypes, os, re, shutil, sys, tempfile, time, traceback

import websocket
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e_lib import ROOT, build, drop_file, paste_file, session, shot, strict_check, wait_text  # noqa: E402

TESTS = []
PAGE = None                     # a private copy of the built page, so that a rebuild cannot disturb a run
SITE = None                     # the same for the hosted page; None when only one page was given to test
TMP = None
PICK = "#create > input[type=file]"
IDLE = "!Dev.trial.on && document.querySelector('#try').textContent == 'Try on the panel'"
LOADED = "!document.querySelector('#work').hidden && document.querySelectorAll('#rel .card').length > 0"


def test(f):
    TESTS.append(f)
    return f


# ---- helpers ----
def image(name):
    return os.path.join(ROOT, "tests", "images", name)


def page(setup=True, **kw):
    """A session; setup=True means that the first-run dialog was answered before."""
    return session(page=PAGE, store={"p.setup": True} if setup else None, **kw)


def text(b, sel):
    return b.eval(f"(document.querySelector({json.dumps(sel)}) || {{}}).innerText || ''")


def ready(b):
    """The interface is up. It starts on the Monitor view."""
    b.wait_for("!!document.querySelector('#drop') && document.querySelectorAll('#tiles .tile').length == 8")


def view(b):
    """The id of the view that is open."""
    return b.eval("[...document.querySelectorAll('#main > section')].filter(e => !e.hidden).map(e => e.id).join()")


def mon_tile(b, n):
    """The text of monitor tile n (0 to 7): [label, value and unit, the line below]."""
    return b.eval(f"[...document.querySelectorAll('#tiles .tile')[{n}].children].map(e => e.innerText.trim()).filter(Boolean)")


def events(b):
    """The texts in the monitor's event list, newest first."""
    return b.eval("[...document.querySelectorAll('#log span')].map(e => e.textContent)")


@contextlib.contextmanager
def second_tab(b, url):
    """One more tab in the same browser. Yields a browser object for it; the tab is closed at the end."""
    tid = b.cmd("Target.createTarget", {"url": url})["targetId"]
    tab = copy.copy(b)
    tab.ws = websocket.create_connection(f"ws://127.0.0.1:{b.port}/devtools/page/{tid}", timeout=30, suppress_origin=True)
    tab.console, tab.errors, tab.events = [], [], []
    try:
        for c in ("Page.enable", "Runtime.enable", "DOM.enable"):
            tab.cmd(c)
        yield tab
        strict_check(tab)
        b.cmd("Target.closeTarget", {"targetId": tid})
    finally:
        tab.ws.close()


def press(b, label, root="body"):
    """Click the visible button whose text starts with `label`."""
    n = b.eval(f"""(() => {{
      document.querySelectorAll('[data-e2e]').forEach(e => e.removeAttribute('data-e2e'));
      const e = [...document.querySelectorAll({json.dumps(root)} + ' button')].filter(e => e.offsetParent && !e.disabled
        && e.textContent.startsWith({json.dumps(label)}));
      if (e[0]) e[0].setAttribute('data-e2e', '1');
      return e.length; }})()""")
    assert n, f"no button {label!r} in {root}"
    b.click("[data-e2e]")


def choose(b, sel, value):
    """Pick an option of a <select>, with the events a person causes."""
    ok = b.eval(f"""(() => {{ const e = [...document.querySelectorAll({json.dumps(sel)})]
      .find(e => [...e.options].some(o => o.value == {json.dumps(value)})); if (!e) return false;
      e.value = {json.dumps(value)}; e.dispatchEvent(new Event('change', {{ bubbles: true }})); return true; }})()""")
    assert ok, f"no option {value!r}"


def load(b, *names):
    b.set_files(PICK, [image(n) if os.path.dirname(n) == "" else n for n in names])
    b.wait_for(LOADED, 30)


def until(fn, what, timeout=10):
    """Wait until fn() is truthy; returns its value."""
    end = time.time() + timeout
    while True:
        v = fn()
        if v:
            return v
        assert time.time() < end, f"timeout: {what}"
        time.sleep(0.1)


def showing(m):
    """What the device shows, without the parts that change on their own."""
    s = m.state()["state"]
    return {k: s[k] for k in ("on", "bri", "ps", "pl", "seg")}


def same_as(m, before, what):
    """The device shows again what it showed before."""
    try:
        until(lambda: showing(m) == before, what, 8)
    except AssertionError:
        raise AssertionError(f"{what}: expected {json.dumps(before)}, the device shows {json.dumps(showing(m))}") from None


def frozen(m):
    return any(s["frz"] for s in m.state()["state"]["seg"])


def save(b):
    """Press Save and wait for the final message."""
    b.click("#save")
    b.wait_for("/ok|bad/.test(document.querySelector('#msg').className)", 40)
    return text(b, "#msg")


def gif(m, name):
    return Image.open(io.BytesIO(m.file(name)))


def effects(m):
    return m.http.get(m.url + "/json/effects", timeout=5).json()


def image_layer(m, preset):
    fx = effects(m).index("Image")
    layers = [s for s in preset["seg"] if s.get("fx") == fx]
    assert len(layers) == 1, f"{len(layers)} image layers in the preset"
    return layers[0]


def upload(m, name, data):
    r = m.http.post(m.url + "/upload", files={"data": ("/" + name, data)}, timeout=5)
    assert r.ok, r.text


# ---- 1. start ----
@test
def start_status_line():
    with page() as (b, m):
        ready(b)
        until(lambda: b.eval("!!Dev.live"), "live view")
        s, i = text(b, "#stat"), m.state()["info"]
        assert f"Storage {m.state()['blocks']}/240 blocks" in s, s
        assert f"of {i['leds']['maxpwr']} mA" in s and "Connected" in s, s
        assert text(b, "#dev") == i["name"]
        assert "Demo picture" in text(b, "#now")
        assert not b.eval("document.querySelector('#dlg').open"), "a dialog is open"
        assert view(b) == "monitor", view(b)
        assert text(b, "#health") == "Running well" and not b.eval("document.querySelectorAll('#health .bad').length"), text(b, "#health")
        assert b.eval("document.querySelectorAll('#main > .box').length") == 0, "a box outside the views"


@test
def effect_details_that_arrive_cut_short_are_asked_again():
    # the firmware now and then sends only the first part of this long answer, with HTTP 200
    def cut(m):
        m.set(fail_next={"path": "/json/fxdata", "cut": True, "times": 2})
        return {}
    with page(files=cut) as (b, m):
        ready(b)
        assert b.eval("Dev.fxdata.length") == b.eval("Dev.effects.length") > 100
        asked = [e for e in m.state()["log"] if e["path"] == "/json/fxdata"]
        assert [bool(e.get("cut")) for e in asked] == [True, True, False], asked


@test
def start_failed_checks():
    cases = (({"ver": "0.15.0"}, "too old", "/update"), ({"matrix": False}, "2D matrix is not set up", "/settings/2D"),
             ({"maxpwr": 0}, "current limiter is off", "/settings/leds"))
    with page() as (b, m):
        ready(b)
        for kw, words, link in cases:
            m.reset()
            m.set(**kw)
            b.open(m.url + "/automatrix.htm")
            ready(b)
            s = text(b, "#health")
            assert words in s and "Running well" not in s, f"{kw}: {s!r}"
            links = b.eval("[...document.querySelectorAll('#health a')].map(a => a.getAttribute('href'))")
            assert m.url + link in links, f"{kw}: {links}"
            assert b.eval("document.querySelectorAll('#main > .box').length") == 0, "failed checks outside the monitor"


# ---- 2. monitor ----
@test
def monitor_tiles_show_the_device():
    with page() as (b, m):
        ready(b)
        until(lambda: mon_tile(b, 7)[1].split()[0].isdigit(), "the live picture in the tiles", 15)
        b.pump(4)
        s = m.state()
        i, st = s["info"], s["state"]
        # The tiles and what the device told the page last, read in one go. The tiles are drawn when the device
        # reports its state and the picture arrives more often, so they are drawn once more from the picture
        # that is counted here.
        got = b.eval("(UI.mon(), { t: [...document.querySelectorAll('#tiles .tile')].map(e => [...e.children].map(x => x.innerText.trim()).filter(Boolean)),"
                     " i: Dev.info, lit: Dev.live.d.reduce((n, v, k, d) => n + (k % 3 == 0 && v + d[k + 1] + d[k + 2] > 8), 0) })")
        t, page_i = got["t"], got["i"]
        num = lambda x: float(x.split()[0])
        assert [x[0] for x in t] == ["Refresh rate", "Current", "Wi-Fi signal", "Free memory", "Uptime", "Storage", "On the panel",
                                     "Preview stream"], [x[0] for x in t]
        # The device's figures move a little from one answer to the next; the page shows the one it was given.
        assert t[0][1] == f"{page_i['leds']['fps']} fps" and abs(num(t[0][1]) - i["leds"]["fps"]) <= 2, t[0]
        assert re.fullmatch(r"Lately \d+–\d+", t[0][2]), t[0]
        ma = num(t[1][1])
        assert ma == page_i["leds"]["pwr"] and 120 + 256 < ma < 850, t[1]
        watts = float(re.fullmatch(r"\d+ mA ≈ ([\d.]+) W", t[1][1]).group(1))
        assert abs(watts - ma / 200) < 0.06, t[1]
        assert t[1][2].startswith(f"850 mA limit, {850 - 120 - 256} mA of it for the LEDs · held back 0 % of the time"), t[1]
        assert t[2][1] == f"{i['wifi']['signal']} %", t[2]
        dbm = re.fullmatch(r"(-\d+) dBm · channel (\d+)", t[2][2])
        assert dbm and abs(int(dbm.group(1)) - i["wifi"]["rssi"]) <= 4 and int(dbm.group(2)) == i["wifi"]["channel"], t[2]
        assert t[3][1] == f"{page_i['freeheap'] >> 10} KB" and abs(num(t[3][1]) - i["freeheap"] / 1024) <= 3, t[3]
        up = page_i["uptime"]
        # A device that never got the time from the network counts from 1970: the tile says so instead.
        assert page_i["time"].startswith("1970-")
        assert t[4][1:] == [f"{up // 3600} h {up // 60 % 60} min", "The device has no clock time"] and 0 <= i["uptime"] - up < 10, t[4]
        clock = b.eval("(Dev.info.time = '2026-12-25, 10:00:00', UI.mon(), document.querySelectorAll('#tiles .tile')[4].lastChild.innerText)")
        assert clock == "2026-12-25, 10:00:00", clock
        assert t[5][1:] == [f"{s['blocks']} of 240 blocks", f"{240 - s['blocks']} free · {len(s['files'])} files"], t[5]
        frame = bytes.fromhex(s["frame"])
        lit = sum(1 for k in range(0, len(frame), 3) if sum(frame[k:k + 3]) > 8)
        assert t[6][1] == f"{got['lit']} of 256 lit" and abs(got["lit"] - lit) <= 8 and lit > 50, (t[6], lit)
        assert re.fullmatch(rf"Showing: preset Demo picture · average output \d+ % · brightness {st['bri']}", t[6][2]), t[6]
        assert re.fullmatch(r"\d+ fps", t[7][1]) and num(t[7][1]) > 0 and t[7][2] == f"Pages connected: {s['ws']}", t[7]
        # The four histories are drawn.
        drawn = b.eval("[...document.querySelectorAll('#tiles canvas')].map(c => c.width > 50 && "
                       "c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(v => v))")
        assert drawn == [True] * 4, drawn
        bars = b.eval("[...document.querySelectorAll('#tiles progress')].map(e => e.value)")
        assert len(bars) == 2 and abs(bars[0] - ma / 850) < 0.01 and abs(bars[1] - s["blocks"] / 240) < 0.01, bars
        about = b.eval("Object.fromEntries([...document.querySelectorAll('#about small')].map(e => [e.textContent, e.nextSibling.textContent]))")
        assert about["Firmware"].startswith(f"WLED {i['ver']} ") and about["LEDs"] == "256 · 16×16", about
        assert about["Boot preset"] == "#1 Demo picture" and about["MAC"] == i["mac"] and about["IP"] == i["ip"], about
        # The list is left alone while nothing in it changes, so that an address can be selected and copied.
        b.eval("window.e2eRow = document.querySelector('#about span'); window.e2eTile = document.querySelector('#tiles .tile')")
        b.wait_for("window.e2eTile !== document.querySelector('#tiles .tile')", 10)
        assert b.eval("window.e2eRow === document.querySelector('#about span')"), "the device list was drawn again without a change"


@test
def monitor_says_when_another_page_has_the_picture():
    """The device sends its picture to one page only. The page that lost it says so instead of showing an old picture's figures."""
    with page() as (b, m):
        ready(b)
        until(lambda: mon_tile(b, 7)[1].split()[0].isdigit(), "the live picture in the tiles", 15)
        assert mon_tile(b, 7)[2] == "Pages connected: 1", mon_tile(b, 7)
        with second_tab(b, m.url + "/automatrix.htm") as tab:
            ready(tab)
            until(lambda: (lambda t: t[1].split()[0].isdigit() and t[-1] == "Pages connected: 2")(mon_tile(tab, 7)),
                  "two pages counted in the second tab", 15)
            until(lambda: "No picture" in mon_tile(b, 7)[-1], "the first tab says that it has no picture", 15)
            assert mon_tile(b, 7)[1].startswith("–") and mon_tile(b, 6)[1].startswith("–"), (mon_tile(b, 6), mon_tile(b, 7))
            assert b.eval("document.querySelectorAll('#tiles .tile b')[7].className") == "bad"
            assert text(b, "#health") == "Running well", "a missing preview is not a fault of the device"


@test
def monitor_events():
    with page() as (b, m):
        ready(b)
        first = events(b)
        assert len(first) == 1 and first[0].startswith("Connected: Automatrix Test · WLED "), first
        # A preset applied in the Presets view: noted although the monitor is not open.
        press(b, "Presets", "#top")
        b.wait_for("document.querySelectorAll('#plist .pre').length == 3")
        b.click("#plist .pre:nth-child(2) .card")
        until(lambda: m.state()["state"]["ps"] == 2, "preset 2 on the device")
        b.wait_for("Dev.state.ps == 2")
        b.pump(0.5)
        press(b, "Monitor", "#top")
        assert view(b) == "monitor", view(b)
        until(lambda: events(b)[0] == "Showing: preset Demo effect", "the preset in the events")
        assert mon_tile(b, 6)[2].startswith("Showing: preset Demo effect"), mon_tile(b, 6)
        # Changed by something else.
        m.http.post(m.url + "/json/state", json={"ps": 3}, timeout=5)
        until(lambda: events(b)[0] == "Showing: playlist Demo playlist", "the playlist in the events")
        press(b, "Power: on", "#side")
        until(lambda: events(b)[0] == "Power: off", "switched off in the events")
        press(b, "Power: off", "#side")
        until(lambda: events(b)[0] == "Power: on", "switched on in the events")
        upload(m, "stray.gif", m.file("demo.gif") + b"\0" * 9000)
        until(lambda: events(b)[0] == "Presets or files changed", "the new file in the events")
        until(lambda: mon_tile(b, 5)[2].endswith("4 files"), "the new file in the storage tile")
        # The device goes away and comes back.
        m.set(offline_ms=11000)
        until(lambda: events(b)[0] == "Connection lost", "the lost connection in the events", 14)
        assert text(b, "#health").startswith("Connection lost"), text(b, "#health")
        assert b.eval("document.querySelector('#health > :first-child').className") == "bad"
        until(lambda: events(b)[0] == "Connected", "the connection back in the events", 20)
        until(lambda: text(b, "#health") == "Running well", "the health line after the connection is back")
        # It restarts: its uptime starts again.
        m.reset()
        until(lambda: "The device restarted" in events(b), "the restart in the events")
        ev = b.eval("[...document.querySelectorAll('#log small')].map(e => [e.textContent, e.nextSibling.textContent, e.nextSibling.className])")
        assert len(ev) <= 60 and all(re.search(r"\d+:\d\d:\d\d", x[0]) for x in ev), ev
        kind = {x[1]: x[2] for x in ev}
        assert kind["Connection lost"] == "bad" and kind["Connected"] == "ok" and kind["The device restarted"] == "bad", kind
        order = [x[1] for x in ev]
        assert order.index("Connected") < order.index("Connection lost") < order.index("Power: off"), f"not newest first: {order}"


@test
def monitor_health_names_the_limiter():
    with page() as (b, m):
        ready(b)
        assert text(b, "#health") == "Running well"
        # The limit is lower than what the picture needs, so the device dims the picture.
        m.set(maxpwr=450)
        until(lambda: "limiter" in text(b, "#health"), "the limiter in the health line", 20)
        s = text(b, "#health")
        assert s.startswith("The limiter holds the picture at 450 mA, so it is dimmer than set. Lower the brightness"), s
        links = b.eval("[...document.querySelectorAll('#health a')].map(a => a.getAttribute('href'))")
        assert links == [m.url + "/settings/leds"], links
        assert events(b)[0] == "The limiter holds the picture at 450 mA", events(b)
        cur = mon_tile(b, 1)
        assert cur[1].startswith("450 mA") and cur[2].startswith(f"450 mA limit, {450 - 120 - 256} mA of it for the LEDs"), cur
        assert int(re.search(r"held back (\d+) % of the time", cur[2]).group(1)) > 0, cur
        assert b.eval("document.querySelectorAll('#tiles .tile b')[1].className") == "bad"
        assert b.eval("document.querySelector('#tiles progress').value") == 1
        # With a limit that the picture stays under, the line clears.
        m.set(maxpwr=850)
        until(lambda: text(b, "#health") == "Running well", "the health line after the limit was raised", 25)
        assert events(b)[0] == "The limiter no longer holds the picture", events(b)
        assert b.eval("document.querySelectorAll('#tiles .tile b')[1].className") == ""


# ---- 3. first run ----
@test
def first_run_setup():
    with page(setup=False) as (b, m):
        b.wait_for("document.querySelector('#dlg').open")
        assert "Set up" in text(b, "#dlg h2")
        before, cfg = showing(m), m.state()["cfg"]
        press(b, "Show test picture", "#dlg")
        want = b.eval("(p => { let s = ''; for (let i = 0; i < p.length; i += 4) s += rgbHex(p, i / 4); return s; })(Dev.pattern())")
        until(lambda: m.state()["frame"] == want, "the test picture on the panel")
        at = lambda x, y: tuple(bytes.fromhex(want[(y * 16 + x) * 6:][:6]))
        r, g, bl, w = at(0, 0), at(15, 0), at(0, 15), at(15, 15)
        assert r[0] and not r[1] and not r[2] and g[1] and not g[0] and bl[2] and not bl[0] and min(w) > 0, "corner colours"
        choose(b, "#dlg select", "usbc2")
        wait_text(b, "Suggested limit 1700 mA")
        press(b, "Apply limit", "#dlg")
        wait_text(b, "Current limit set to 1700 mA")
        now = m.state()["cfg"]
        assert now["hw"]["led"]["fps"] == cfg["hw"]["led"]["fps"] == 80, "frame rate changed"
        writes = [e["body"] for e in m.log("/json/cfg") if e["method"] == "POST"]
        assert len(writes) == 1 and writes[0]["hw"]["led"]["fps"] == 80, "the frame rate was reset and then repaired"
        cfg["hw"]["led"]["maxpwr"] = 1700
        assert now == cfg, "more than the limit changed in the config"
        assert m.state()["frame"] == want, "the test picture went away before the dialog was closed"
        press(b, "Done", "#dlg")
        same_as(m, before, "panel after set-up")
        # a panel that passes its checks goes straight to its first picture
        assert view(b) == "create", view(b)
        b.open(m.url + "/automatrix.htm")
        ready(b)
        b.pump(0.5)
        assert not b.eval("document.querySelector('#dlg').open"), "set-up opens a second time"


# ---- 4. default flow ----
@test
def create_still_defaults():
    with page() as (b, m):
        ready(b)
        files = set(m.files())
        # The drop zone opens the file dialog.
        press(b, "Create", "#top")
        assert view(b) == "create", view(b)
        b.cmd("Page.setInterceptFileChooserDialog", {"enabled": True})
        b.click("#drop")
        until(lambda: b.pump(0.1) or "Page.fileChooserOpened" in b.events, "file dialog", 5)
        load(b, "icon_heart_black.png")
        n = b.eval("['#sty', '#cand', '#rel'].map(s => document.querySelectorAll(s + ' .card').length)")
        assert n[0] == 5 and n[1] == 3 and 3 <= n[2] <= 6, f"cards per step: {n}"
        for s in ("#sty", "#cand", "#rel"):
            on = b.eval(f"document.querySelectorAll('{s} .card[aria-pressed=true]').length")
            assert on == 1, f"{on} cards preselected in {s}"
        assert "of 850 mA" in text(b, "#cur"), text(b, "#cur")
        title = text(b, "#rel .card[aria-pressed=true] b")
        # Save while the try-out still runs.
        b.wait_for("Dev.trial.on")
        msg = save(b)
        assert "Saved as preset 4" in msg, msg
        s = m.state()
        p, new = s["presets"]["4"], set(s["files"]) - files
        assert len(new) == 1, f"new files: {new}"
        layer = image_layer(m, p)
        assert layer["n"] in new, f"image layer names {layer['n']!r}, the file is {new}"
        im = gif(m, layer["n"])
        assert im.size == (16, 16) and getattr(im, "n_frames", 1) == 1, f"{im.size}"
        assert any(max(c) > 40 for c in im.convert("RGB").getdata()), "the picture is black"
        other = [x["fx"] for x in p["seg"] if x is not layer and x.get("stop") != 0]
        names = effects(m)
        assert [names[x] for x in other] == ([] if title == "No effect" else [title]), f"{title!r}: {other}"
        assert 0 < p["bri"] < 255, f"brightness {p['bri']}"
        assert s["state"]["ps"] == 4 and s["state"]["bri"] == p["bri"], "the new preset is not showing"
        for _ in range(8):
            leds = m.state()["info"]["leds"]
            assert leds["pwr"] < leds["maxpwr"], f"{leds['pwr']} mA of {leds['maxpwr']}"
            time.sleep(0.1)
        assert not b.eval("Dev.trial.on") and not frozen(m), "the try-out is still on the panel"


@test
def create_chosen_effect():
    """A style, a candidate and an effect picked by hand end up in the preset, whatever the effect's number is."""
    with page() as (b, m):
        ready(b)
        load(b, "avatar_robot.png")
        b.eval("document.querySelectorAll('#sty .card')[2].click(); document.querySelectorAll('#cand .card')[2].click()")
        b.wait_for("document.querySelectorAll('#sty .card')[2].ariaPressed == 'true' && document.querySelectorAll('#cand .card')[2].ariaPressed == 'true'")
        title = b.eval("""(() => { const c = [...document.querySelectorAll('#rel .card')].filter(c => c.querySelector('b').textContent != 'No effect').pop();
          c.click(); return c.querySelector('b').textContent; })()""")
        assert text(b, "#rel .card[aria-pressed=true] b") == title
        b.eval("document.querySelector('#nm').value = 'My robot'")
        msg = save(b)
        assert "Saved" in msg, msg
        p = m.presets()["4"]
        layer = image_layer(m, p)
        assert p["n"] == "My robot" and layer["n"] == "My_robot.gif", (p["n"], layer["n"])
        assert effects(m).index(title) in [s.get("fx") for s in p["seg"]], title


# ---- 5. other ways in ----
@test
def drop_and_paste():
    with page() as (b, m):
        ready(b)
        # Dropped on the Monitor view: the picture opens in Create.
        drop_file(b, "#tiles", image("icon_star_white.png"))
        b.wait_for(LOADED, 30)
        assert view(b) == "create", view(b)
        assert "icon_star_white.png" in text(b, "#info")
        first = b.eval("document.querySelector('#src').toDataURL()")
        b.wait_for("Dev.trial.on")
        paste_file(b, image("photo_duck.png"))
        b.wait_for("document.querySelector('#info').textContent.includes('photo_duck.png')", 30)
        assert b.eval("document.querySelector('#nm').value") == "photo_duck"
        assert b.eval("document.querySelector('#src').toDataURL()") != first, "the source picture did not change"
        # Pasted while the Presets view is open.
        press(b, "Presets", "#top")
        paste_file(b, image("icon_star_white.png"))
        b.wait_for("document.querySelector('#info').textContent.includes('icon_star_white.png')", 30)
        assert view(b) == "create", view(b)


# ---- 6. animation ----
@test
def create_animation():
    with page() as (b, m):
        ready(b)
        load(b, "anim_ball.gif")
        assert "frames" in text(b, "#info"), text(b, "#info")
        msg = save(b)
        assert "Saved" in msg, msg
        im = gif(m, image_layer(m, m.presets()["4"])["n"])
        assert im.size == (16, 16) and im.n_frames > 1, f"{im.size}, {im.n_frames} frames"
        im.seek(0)
        a = im.convert("RGB").tobytes()
        im.seek(im.n_frames // 2)
        assert im.convert("RGB").tobytes() != a, "the frames are all the same"


# ---- 7. batch ----
BATCH = "#batch > b"
BATCH_DONE = "[...document.querySelectorAll('#batch button')].some(e => !e.hidden && e.textContent == 'Presets')"


def batch_cards(b):
    """The cards of a batch: [[name, what became of it, class of that line]]."""
    return b.eval("[...document.querySelectorAll('#batch .card')].map(e => [e.querySelector('b').textContent, e.lastChild.textContent, e.lastChild.className])")


def batch_buttons(b):
    return b.eval("[...document.querySelectorAll('#batch button')].filter(e => !e.hidden).map(e => e.textContent)")


def new_presets(m, old):
    """(the single presets, the playlists) that were not there before, each {id: preset}."""
    new = {k: p for k, p in m.presets().items() if k not in old}
    return ({k: p for k, p in new.items() if "playlist" not in p}, {k: p for k, p in new.items() if "playlist" in p})


@test
def batch_makes_a_playlist():
    names = ["icon_star_white.png", "photo_apple.png", "pixel_mushroom16.png"]
    with page() as (b, m):
        ready(b)
        old = m.presets()
        b.set_files(PICK, [image(n) for n in names])
        b.wait_for("!document.querySelector('#batch').hidden", 10)
        # the steps stay out of sight while the batch runs: there is nothing to press but Cancel
        seen = set()

        def done():
            seen.add((view(b), b.eval("document.querySelector('#work').hidden"), tuple(batch_buttons(b)), text(b, "#bst")))
            return b.eval(BATCH_DONE)
        until(done, "the batch ends", 90)
        running = [x for x in seen if x[2] != ("Presets",)]
        assert running and all(x[:3] == ("create", True, ("Cancel",)) for x in running), running
        said = {x[3] for x in seen}
        assert any(x.startswith("Trying ") for x in said) and any(x.startswith("Saved as preset ") for x in said), said
        single, lists = new_presets(m, old)
        assert len(single) == 3 and len(lists) == 1, f"{list(single)} {list(lists)}"
        used = [image_layer(m, single[k])["n"] for k in sorted(single, key=int)]
        assert len(set(used)) == 3 and all(gif(m, n).size == (16, 16) for n in used), f"{used}"
        pid, pl = next(iter(lists.items()))
        assert sorted(pl["playlist"]["ps"]) == sorted(map(int, single)), pl["playlist"]
        until(lambda: m.state()["state"]["pl"] == int(pid), "the playlist runs")
        # what happened stays on the page: the sentence, a card for every picture with its preset, the way to the presets
        s = text(b, BATCH)
        assert s == f"3 of 3 pictures are saved as presets. The panel plays them as the playlist {pl['n']}.", s
        cards = batch_cards(b)
        assert [c[0] for c in cards] == ["icon_star_white", "photo_apple", "pixel_mushroom16"], cards
        assert [c[1].split(" · ")[0] for c in cards] == ["#" + k for k in sorted(single, key=int)] and not any(c[2] for c in cards), cards
        assert b.eval("document.querySelector('#batch progress').value") == 1 and batch_buttons(b) == ["Presets"]
        assert b.eval("document.querySelector('#work').hidden") and not frozen(m)
        assert {k: m.presets()[k] for k in old} == old, "older presets changed"
        press(b, "Presets", "#batch")
        assert view(b) == "presets"
        # one picture after a batch opens in the steps as ever, and the batch makes room
        load(b, "icon_heart_black.png")
        assert b.eval("document.querySelector('#batch').hidden")


@test
def a_batch_counts_what_is_on_the_device():
    """A preset that was written counts, also when the answer to its request was lost; a picture that failed
    is named, and can be tried again without a second playlist."""
    names = ["icon_star_white.png", "photo_apple.png", "pixel_mushroom16.png"]
    with page() as (b, m):
        ready(b)
        old = m.presets()
        # Picture 1: the presets are written, then reading them back fails once. Picture 2: the upload is refused.
        b.eval("""(() => { const up = api.upload, js = api.json; let n = 0;
          api.upload = async (name, blob) => {
            if (name == 'photo_apple.gif' && !window.__refused) { window.__refused = 1; throw Error('refused for the test'); }
            const r = await up(name, blob);
            if (name == 'presets.json' && !n++) api.json = async p => { api.json = js; throw Error('lost for the test'); };
            return r; }; })()""")
        b.set_files(PICK, [image(n) for n in names])
        b.wait_for(BATCH_DONE, 90)
        single, lists = new_presets(m, old)
        assert len(single) == 2 and len(lists) == 1, f"{list(single)} {list(lists)}"
        pid, pl = next(iter(lists.items()))
        cards = batch_cards(b)
        assert cards[0][1].startswith("#4") and cards[2][1].startswith("#5") and cards[1][1:] == ["refused for the test", "bad"], cards
        assert sorted(pl["playlist"]["ps"]) == [4, 5], pl["playlist"]
        assert text(b, BATCH).startswith("2 of 3 pictures are saved as presets. The panel plays them as the playlist"), text(b, BATCH)
        assert batch_buttons(b) == ["Go on with the rest", "Presets"], batch_buttons(b)
        assert b.eval("document.querySelector('#batch progress').value") < 1
        # the rest: only the picture that has no preset runs again, and the same playlist gets all three
        press(b, "Go on with the rest", "#batch")
        b.wait_for(BATCH_DONE + " && document.querySelector('#batch progress').value == 1", 60)
        single, lists = new_presets(m, old)
        assert len(single) == 3 and list(lists) == [pid], f"{list(single)} {list(lists)}"
        assert sorted(lists[pid]["playlist"]["ps"]) == sorted(map(int, single)), lists[pid]["playlist"]
        assert [c[2] for c in batch_cards(b)] == ["", "", ""] and len(batch_cards(b)) == 3, batch_cards(b)
        assert text(b, BATCH).startswith("3 of 3 pictures are saved as presets."), text(b, BATCH)
        assert batch_buttons(b) == ["Presets"] and not frozen(m)
        until(lambda: m.state()["state"]["pl"] == int(pid), "the playlist runs")


@test
def a_batch_that_was_stopped_goes_on():
    names = ["icon_star_white.png", "photo_apple.png", "pixel_mushroom16.png", "icon_heart_black.png"]
    with page() as (b, m):
        ready(b)
        old = m.presets()
        b.set_files(PICK, [image(n) for n in names])
        b.wait_for("document.querySelectorAll('#batch .card').length == 2", 60)
        press(b, "Cancel", "#batch")
        b.wait_for(BATCH_DONE, 30)
        s = text(b, BATCH)
        single, lists = new_presets(m, old)
        assert s.startswith("Stopped. ") and f"{len(single)} of 4 pictures are saved as presets." in s and not lists, (s, list(single), list(lists))
        assert 1 <= len(single) <= 2 and batch_buttons(b) == ["Go on with the rest", "Presets"], (list(single), batch_buttons(b))
        assert not frozen(m)
        press(b, "Go on with the rest", "#batch")
        b.wait_for(BATCH_DONE + " && document.querySelector('#batch progress').value == 1", 90)
        single, lists = new_presets(m, old)
        assert len(single) == 4 and len(lists) == 1, f"{list(single)} {list(lists)}"
        got = [p["n"] for k, p in sorted(single.items(), key=lambda x: int(x[0]))]
        assert got == sorted(n[:-4] for n in names), (got, batch_cards(b))   # a batch goes by name
        assert len(batch_cards(b)) == 4


# ---- 8. try-out ----
@test
def tryout_gives_the_panel_back():
    with page() as (b, m):
        ready(b)
        before = showing(m)
        load(b, "icon_heart_black.png")
        until(lambda: frozen(m), "trial layers on the device")
        s = m.state()["state"]
        assert s["ps"] == -1 and s["seg"] != before["seg"]
        assert "try-out" in until(lambda: "try-out" in text(b, "#now") and text(b, "#now"), "side panel says try-out")
        # Every recipe is played and recorded, then the panel is given back.
        b.wait_for(IDLE, 40)
        same_as(m, before, "after the whole try-out")
        moving = b.eval("[...document.querySelectorAll('#rel canvas')].filter(c => c.a.fr.length > 1).length")
        assert moving > 0, "no effect preview was recorded"
        # Stopped half way.
        b.click("#try")
        b.wait_for("Dev.trial.on")
        until(lambda: frozen(m), "trial layers on the device")
        b.click("#try")
        b.wait_for(IDLE)
        # A second one right after the first one ended.
        for _ in range(3):
            b.click("#try")
            b.wait_for("Dev.trial.on")
            b.pump(0.3)
            b.click("#try")
            b.wait_for(IDLE)
        same_as(m, before, "after stopping and restarting quickly")


@test
def tryout_over_a_playlist():
    with page() as (b, m):
        ready(b)
        m.http.post(m.url + "/json/state", json={"ps": 3}, timeout=5)
        b.wait_for("Dev.state.pl == 3")
        load(b, "icon_star_white.png")
        b.wait_for(IDLE, 40)
        until(lambda: m.state()["state"]["pl"] == 3, "the playlist runs again")
        b.click("#try")
        until(lambda: frozen(m), "trial layers on the device")
        b.click("#try")
        b.wait_for(IDLE)
        until(lambda: m.state()["state"]["pl"] == 3, "the playlist runs again")


@test
def tryout_over_an_unsaved_state():
    with page() as (b, m):
        ready(b)
        m.http.post(m.url + "/json/state", timeout=5, json={
            "on": True, "bri": 33, "seg": [{"id": 0, "fx": 9, "n": ""}, {"id": 1, "stop": 0}]})
        b.wait_for("Dev.state.ps < 0 && Dev.state.bri == 33")
        before = showing(m)
        load(b, "icon_star_white.png")
        until(lambda: frozen(m), "trial layers on the device")
        b.click("#try")
        b.wait_for(IDLE)
        same_as(m, before, "after a try-out over an unsaved state")


@test
def tryout_keeps_a_change_made_since_the_last_one():
    """Switch the panel off right after a try-out, start another one, stop it: the panel must be off again."""
    with page() as (b, m):
        ready(b)
        load(b, "icon_star_white.png")
        b.wait_for("Dev.trial.on")
        b.click("#try")
        b.wait_for(IDLE)
        # The page has seen that the panel shows preset 1 again.
        b.wait_for("Dev.state.ps == 1")
        press(b, "Power: on", "#side")
        b.wait_for("!Dev.state.on")
        b.click("#try")
        until(lambda: frozen(m), "trial layers on the device")
        b.click("#try")
        b.wait_for(IDLE)
        b.pump(1)
        assert not m.state()["state"]["on"], "the panel was off before the second try-out and is on after it"


@test
def tryout_page_left_or_closed():
    with page() as (b, m):
        ready(b)
        before = showing(m)
        load(b, "icon_heart_black.png")
        until(lambda: frozen(m), "trial layers on the device")
        b.open(m.url + "/pixelforge.htm")
        same_as(m, before, "after leaving the page during a try-out")
        # The same page in a second tab, which is then closed.
        with second_tab(b, m.url + "/automatrix.htm") as tab:
            ready(tab)
            load(tab, "icon_heart_black.png")
            until(lambda: frozen(m), "trial layers on the device")
        same_as(m, before, "after closing the tab during a try-out")


# ---- 9. presets ----
@test
def presets_view():
    tile = lambda n: f"#plist .pre:nth-child({n})"
    with page() as (b, m):
        ready(b)
        press(b, "Presets", "#top")
        b.wait_for("document.querySelectorAll('#plist .pre').length == 3")
        # Apply.
        b.click(tile(2) + " .card")
        until(lambda: m.state()["state"]["ps"] == 2, "preset 2 on the device")
        b.wait_for(f"document.querySelector('{tile(2)}').classList.contains('on')")
        # Replace the picture of preset 1: same id, name and file, other content.
        old, pic = m.presets(), m.file("demo.gif")
        b.cmd("Page.setInterceptFileChooserDialog", {"enabled": True})
        press(b, "Replace picture", tile(1))
        b.set_files("#plist input[type=file]", [image("pixel_mushroom16.png")])
        b.wait_for(LOADED, 30)
        assert "Saving updates preset 1 and its picture." in text(b, "#msg"), text(b, "#msg")
        assert text(b, "#save") == "Save changes"
        msg = save(b)
        assert "Saved as preset 1" in msg, msg
        now = m.presets()
        assert set(now) == set(old) and now["1"]["n"] == old["1"]["n"], f"{list(now)}"
        assert image_layer(m, now["1"])["n"] == "demo.gif" and m.file("demo.gif") != pic, "the picture was not replaced"
        assert {k: now[k] for k in "23"} == {k: old[k] for k in "23"}, "other presets changed"
        # Delete: Cancel keeps it, Delete removes it and its picture.
        press(b, "Presets", "#top")
        press(b, "Delete", tile(1))
        b.wait_for("document.querySelector('#dlg').open")
        assert "Demo picture" in text(b, "#dlg h2")
        press(b, "Cancel", "#dlg")
        b.pump(0.5)
        assert m.presets() == now, "Cancel deleted the preset"
        press(b, "Delete", tile(1))
        b.wait_for("document.querySelector('#dlg').open")
        press(b, "Delete", "#dlg")
        until(lambda: "1" not in m.presets(), "preset 1 deleted")
        until(lambda: "demo.gif" not in m.files(), "its picture deleted")
        assert m.presets() == {k: now[k] for k in "023"}
        b.wait_for("document.querySelectorAll('#plist .pre').length == 2")
        # Roll back the deletion.
        press(b, "Roll back", "#snaps")
        b.wait_for("document.querySelector('#dlg').open")
        press(b, "Roll back", "#dlg")
        until(lambda: m.presets() == now, "presets rolled back")
        b.wait_for("document.querySelectorAll('#plist .pre').length == 3")


@test
def preset_edit_keeps_the_preset_and_its_file():
    """Edit loads the preset's own picture from the device; saving writes the same preset and the same file."""
    one = "#plist .pre:nth-child(1)"
    with page() as (b, m):
        ready(b)
        press(b, "Presets", "#top")
        b.wait_for("document.querySelectorAll('#plist .pre').length == 3")
        acts = b.eval("[...document.querySelectorAll('#plist .pre')].map(e => [...e.querySelectorAll('.row button')].map(x => x.textContent))")
        assert acts == [["Showing now", "Edit", "Replace picture", "Delete"], ["Show", "Delete"], ["Show", "Delete"]], acts
        old, pic, files = m.presets(), m.file("demo.gif"), set(m.files())
        asked = len(m.log("/demo.gif"))
        press(b, "Edit", one)
        b.wait_for(LOADED, 30)
        assert len(m.log("/demo.gif")) == asked + 1, "the picture was not read from the device"
        assert view(b) == "create", view(b)
        assert "demo.gif" in text(b, "#info") and b.eval("document.querySelector('#nm').value") == "Demo picture", text(b, "#info")
        # The picture in the steps is the one on the device: the source view shows it 12.5 times as large, in the middle.
        want = list(Image.open(io.BytesIO(pic)).convert("RGB").getdata())
        src = b.eval("(c => { const d = c.getContext('2d').getImageData(0, 0, 256, 256).data, o = [];"
                     " for (let k = 0; k < 256; k++) { const p = ((28 + (k >> 4) * 12.5 + 6 | 0) * 256 + (28 + k % 16 * 12.5 + 6 | 0)) * 4;"
                     " o.push([d[p], d[p + 1], d[p + 2]]); } return o; })(document.querySelector('#src'))")
        same = sum(1 for c, d in zip(want, src) if max(abs(x - y) for x, y in zip(c, d)) < 40)
        assert same > 240, f"only {same} of 256 pixels of the source view match demo.gif"
        # Another effect, then save.
        title = b.eval("""(() => { const c = [...document.querySelectorAll('#rel .card')].pop(); c.click(); return c.querySelector('b').textContent; })()""")
        b.wait_for("document.querySelector('#rel .card:last-child').ariaPressed == 'true'")
        assert text(b, "#save") == "Save changes"
        msg = save(b)
        assert "Saved as preset 1" in msg, msg
        s = m.state()
        now = s["presets"]
        assert set(now) == set(old) and now["1"]["n"] == "Demo picture", f"{list(now)}"
        layer = image_layer(m, now["1"])
        assert layer["n"] == "demo.gif" and set(s["files"]) == files, (layer["n"], s["files"])
        other = [x["fx"] for x in now["1"]["seg"] if x is not layer and x.get("stop") != 0]
        names = effects(m)
        assert [names[x] for x in other] == ([] if title == "No effect" else [title]), f"{title!r}: {other}"
        assert {k: now[k] for k in "23"} == {k: old[k] for k in "23"}, "other presets changed"
        assert s["state"]["ps"] == 1, showing(m)
        im = gif(m, "demo.gif")
        assert im.size == (16, 16) and sum(1 for c in im.convert("RGB").getdata() if max(c) > 40) > 60, "the saved picture lost the drawing"


# ---- 10. settings ----
# Changing the language reloads the page. For a moment the new document has no root element, so the
# waits below must not assume one.
def settings(b, label="Settings"):
    press(b, label, "#top")
    b.wait_for("document.querySelector('#dlg').open")


@test
def settings_language_and_panel():
    with page() as (b, m):
        ready(b)
        settings(b)
        choose(b, "#dlg select", "zh")
        b.wait_for("(document.documentElement || {}).lang == 'zh' && !!document.querySelector('#drop')")
        for s in ("\u76d1\u63a7", "\u5236\u4f5c", "\u9884\u8bbe", "\u8bbe\u7f6e", "\u5df2\u8fde\u63a5"):
            assert s in text(b, "#top"), f"{ascii(s)} missing in the top bar"
        assert "Settings" not in text(b, "body")
        ready(b)
        english = b.eval("[...document.querySelectorAll('#monitor small, #monitor h2, #health div')].map(e => e.firstChild && e.firstChild.nodeValue || '')"
                         ".filter(s => /[A-Za-z]{4}/.test(s) && !/[\\u4e00-\\u9fff]/.test(s))")
        assert english == [], f"English on the Chinese monitor: {english}"
        settings(b, "\u8bbe\u7f6e")
        choose(b, "#dlg select", "en")
        b.wait_for("(document.documentElement || {}).lang == 'en' && !!document.querySelector('#drop')")
        assert "Settings" in text(b, "#top")
        # The front plate changes what is suggested for the same picture.
        load(b, "photo_duck.png")
        grid = text(b, "#sty .card[aria-pressed=true] b")
        settings(b)
        choose(b, "#dlg select", "soft")
        press(b, "Close", "#dlg")
        b.wait_for("document.querySelector('#sty .card[aria-pressed=true] b').textContent == 'Colour blocks'")
        assert grid != "Colour blocks", "a clear subject on the grid panel should not become colour blocks"
        b.open(m.url + "/automatrix.htm")
        ready(b)
        assert b.eval("Prefs.get('panel')") == "soft", "the front plate was not remembered"


@test
def settings_say_that_the_chinese_file_is_missing():
    """On the device the Chinese texts are a second file. Without it the page stays English and says why."""
    with page(lang="zh") as (b, m):
        ready(b)
        assert "\u76d1\u63a7" in text(b, "#top"), "the page is not Chinese although the file is there"
        m.set(fail_next={"path": "/automatrix-zh.js", "status": 404, "times": 9})
        b.open(m.url + "/automatrix.htm")
        ready(b)
        assert "Monitor" in text(b, "#top") and b.eval("document.documentElement.lang") == "zh", text(b, "#top")
        settings(b)
        s = text(b, "#dlg .bad")
        assert "automatrix-zh.js.gz" in s and "not on the device" in s, s
        assert m.url + "/edit" in b.eval("[...document.querySelectorAll('#dlg .bad a')].map(a => a.getAttribute('href'))")
        # English can be chosen, and then nothing is missing.
        m.set(fail_next=None)
        choose(b, "#dlg select", "en")
        b.wait_for("(document.documentElement || {}).lang == 'en' && !!document.querySelector('#drop')")
        ready(b)
        settings(b)
        assert "automatrix-zh" not in text(b, "#dlg"), text(b, "#dlg")


@test
def settings_backup_and_restore():
    backup_and_restore(2)


@test
def settings_restore_while_the_picture_is_showing():
    backup_and_restore(1)


def backup_and_restore(preset):
    """Back up, lose the presets and change a picture, restore, while `preset` is on the panel."""
    down = os.path.join(TMP, f"downloads-{preset}")
    os.makedirs(down, exist_ok=True)
    with page() as (b, m):
        ready(b)
        m.http.post(m.url + "/json/state", json={"ps": preset}, timeout=5)
        b.wait_for(f"Dev.state.ps == {preset}")
        b.cmd("Page.setDownloadBehavior", {"behavior": "allow", "downloadPath": down})
        presets, pic, info = m.presets(), m.file("demo.gif"), m.state()["info"]
        settings(b)
        press(b, "Back up", "#dlg")
        wait_text(b, "Backup saved: 3 files")
        name = until(lambda: [f for f in os.listdir(down) if f.endswith(".json")], "download")[0]
        path = os.path.join(down, name)
        raw = until(lambda: open(path, encoding="utf-8").read(), "download content")
        o = json.loads(raw)
        inside = {f["name"]: base64.b64decode(f["b64"]) for f in o["files"]}
        assert inside["demo.gif"] == pic and json.loads(inside["presets.json"]) == presets, list(inside)
        for secret in (m.url.split("//")[1], "127.0.0.1", str(m.port), info["ip"], info["mac"]):
            assert secret not in raw and secret not in name, "the backup names the device's address"
            assert all(secret.encode() not in d for n, d in inside.items()), "a file in the backup names the device's address"
        press(b, "Close", "#dlg")
        upload(m, "presets.json", b'{"0":{}}')
        if preset != 1:
            m.http.get(m.url + "/edit?func=delete&path=/demo.gif", timeout=5)
            assert "demo.gif" not in m.files()
        settings(b)
        b.set_files("#dlg input[type=file]", [path])
        wait_text(b, "Restore all presets")
        press(b, "Restore", "#dlg")
        done = b.wait_for("[...document.querySelectorAll('#toasts .toast.bad, #toasts .toast.ok')].map(e => e.textContent)"
                          ".filter(s => !s.startsWith('Backup saved'))[0]")
        assert done == "Restored", f"restore while preset {preset} is showing: {done}"
        assert m.presets() == presets and m.file("demo.gif") == pic


@test
def settings_remove_unused_pictures():
    with page() as (b, m):
        ready(b)
        upload(m, "stray.gif", m.file("demo.gif") + b"\0" * 600)
        b.open(m.url + "/automatrix.htm")
        ready(b)
        settings(b)
        press(b, "Remove unused pictures (1)", "#dlg")
        b.wait_for("[...document.querySelectorAll('#dlg .hint')].some(e => e.textContent == 'stray.gif')")
        press(b, "Remove", "#dlg")
        until(lambda: "stray.gif" not in m.files(), "stray.gif removed")
        assert {"demo.gif", "presets.json", "cfg.json"} == set(m.files())
        settings(b)
        assert b.eval("[...document.querySelectorAll('#dlg button')].find(e => e.textContent.startsWith('Remove unused')).disabled")


@test
def picture_on_the_device_becomes_a_preset():
    """A GIF that something else put on the device (PixelForge, the file editor) enters the steps."""
    im = Image.new("RGB", (16, 16), (0, 0, 0))
    for x, y in ((4, 4), (11, 4), (4, 11), (5, 12), (6, 12), (7, 12), (8, 12), (9, 12), (10, 12), (11, 11)):
        im.putpixel((x, y), (255, 180, 0))
    data = io.BytesIO()
    im.save(data, "GIF")
    with page() as (b, m):
        ready(b)
        upload(m, "drawn.gif", data.getvalue())
        b.open(m.url + "/automatrix.htm")
        ready(b)
        press(b, "Presets")
        b.wait_for("!document.querySelector('#lone').hidden")
        assert text(b, "#olist").startswith("drawn.gif"), text(b, "#olist")
        press(b, "Make a preset", "#olist")
        b.wait_for(LOADED, 30)
        assert b.eval("document.querySelector('#nm').value") == "drawn"
        assert "drawn.gif" in text(b, "#msg"), text(b, "#msg")
        msg = save(b)
        assert "Saved as preset 4" in msg, msg
        s = m.state()
        assert image_layer(m, s["presets"]["4"])["n"] == "drawn.gif"
        assert sorted(f for f in s["files"] if f.endswith(".gif")) == ["demo.gif", "drawn.gif"], s["files"]
        lit = sum(1 for c in gif(m, "drawn.gif").convert("RGB").getdata() if max(c) > 40)
        assert lit == 10, f"{lit} lit pixels, the drawing has 10"
        press(b, "Presets")
        b.wait_for("document.querySelector('#lone').hidden")


@test
def save_lowers_the_brightness_when_the_limiter_holds_the_picture():
    """The estimate can be too low. The device's own figure decides, and the preset is corrected."""
    with page() as (b, m):
        ready(b)
        load(b, "icon_heart_black.png")
        b.wait_for(IDLE, 60)
        # The power supply turns out weaker than the page was told when it tuned the picture.
        m.set(maxpwr=600)
        msg = save(b)
        assert "Saved as preset 4" in msg and "brightness was lowered" in msg, msg
        assert b.eval("document.querySelector('#msg').className") == "ok"
        s = m.state()
        assert s["state"]["ps"] == 4 and s["state"]["bri"] == s["presets"]["4"]["bri"], showing(m)
        assert s["info"]["leds"]["pwr"] < 600 * 0.98, s["info"]["leds"]
        assert not frozen(m)


# ---- reading back, and batches from a folder ----
def note(b):
    """The read-back line of the chosen recipe: (like %, lit %, mA, whole text, class), or None."""
    s, c = text(b, "#rb"), b.eval("document.querySelector('#rb').className")
    mt = re.search(r"From the frames the panel sent back: (\d+)% like the picture, (\d+)% of the LEDs lit, (\d+) mA at the peak\.", s)
    return (int(mt[1]), int(mt[2]), int(mt[3]), s, c) if mt else None


def pick_effect(b):
    """Choose the first recipe that has an effect; returns its name."""
    names = b.eval("[...document.querySelectorAll('#rel .card b')].map(e => e.textContent)")
    i = next(i for i, n in enumerate(names) if n != "No effect")
    b.eval(f"document.querySelectorAll('#rel .card')[{i}].click()")
    return names[i]


def effect_layer(m, preset):
    fx = effects(m).index("Image")
    return next(s for s in preset["seg"] if s.get("stop", 1) and s.get("fx") != fx)


@test
def tryout_is_read_back_and_measured():
    """What the live view recorded of a recipe is measured against the picture and shown for the chosen one."""
    with page() as (b, m):
        ready(b)
        load(b, "icon_heart_black.png")
        b.wait_for(IDLE, 60)
        pick_effect(b)
        like, lit, ma, s, cls = note(b)
        limit = m.state()["info"]["leds"]["maxpwr"]
        assert like >= 45 and 5 < lit <= 100 and 376 < ma <= limit * 0.92 + 1, s
        assert cls == "hint" and "calmer" not in s and "still" not in s, s
        # in plain words first, and next to the Save button, with what will be saved
        assert s.startswith("On the panel the picture stays clear under this effect."), s
        assert b.eval("document.querySelector('#rb').parentNode.contains(document.querySelector('#save'))")
        # the picture alone reads back as itself, so there is nothing to say
        names = b.eval("[...document.querySelectorAll('#rel .card b')].map(e => e.textContent)")
        b.eval(f"document.querySelectorAll('#rel .card')[{names.index('No effect')}].click()")
        assert text(b, "#rb") == ""


@test
def a_recipe_that_hides_the_picture_gets_a_calmer_second_round():
    """Failing the measurement replaces the recipe by its calmer form, tries that once, and saves that."""
    with page() as (b, m):
        ready(b)
        load(b, "icon_heart_black.png")
        b.wait_for(IDLE, 60)
        name = pick_effect(b)
        assert "Saved as preset 4" in save(b)
        first = effect_layer(m, m.presets()["4"])
        # From here on nothing passes: every effect is taken for one that covers the picture.
        b.eval("Check.LIKE = 2")
        b.wait_for(IDLE, 20)
        seen = set()
        press(b, "Try on the panel")

        def done():
            seen.add(text(b, "#st3"))
            return len(seen) > 1 and b.eval(IDLE)
        until(done, "the second try-out ends", 120)
        assert f"Trying {name} on the panel…" in seen and f"Trying {name} again, calmer…" in seen, seen
        like, lit, ma, s, cls = note(b)
        assert cls == "bad" and "The effect still covers much of the picture." in s, s
        assert "Saved as preset 5" in save(b)
        second = effect_layer(m, m.presets()["5"])
        assert second["fx"] == first["fx"] and second["bri"] == first["bri"] >> 1, f"{first['bri']} -> {second['bri']}"
        # One second round, not more: trying again leaves the calmer form as it is.
        press(b, "Try on the panel")
        seen.clear()
        until(done, "the third try-out ends", 120)
        assert not any("again, calmer" in s for s in seen), seen
        assert not frozen(m)


@test
def the_brightness_follows_what_was_read_back():
    """A recording that would go over the limit lowers the brightness the preset is saved with."""
    with page() as (b, m):
        ready(b)
        load(b, "icon_heart_black.png")
        b.wait_for(IDLE, 60)
        pick_effect(b)
        like, lit, ma, s, cls = note(b)
        limit = m.state()["info"]["leds"]["maxpwr"]
        assert ma <= limit * 0.92 + 1, s
        save(b)
        st = m.state()
        assert st["info"]["leds"]["pwr"] < limit * 0.98, st["info"]["leds"]


def folder_entries(files):
    """JS for the entry a browser hands over when a folder is dropped. files: {relative path: local path}."""
    data = {}
    for rel, p in files.items():
        with open(p, "rb") as f:
            data[rel] = [mimetypes.guess_type(p)[0] or "", base64.b64encode(f.read()).decode()]
    return f"""(() => {{
      const files = {json.dumps(data)};
      const file = p => ({{ isFile: true, file: ok => ok(new File([Uint8Array.from(atob(files[p][1]), c => c.charCodeAt(0))], p.split('/').pop(), {{ type: files[p][0] }})) }});
      const dir = pre => ({{ isDirectory: true, createReader() {{ let done = 0; return {{ readEntries(ok) {{
        if (done++) return ok([]);
        const kids = new Set(Object.keys(files).filter(p => p.startsWith(pre)).map(p => p.slice(pre.length).split('/')[0]));
        ok([...kids].map(k => files[pre + k] ? file(pre + k) : dir(pre + k + '/'))); }} }}; }} }});
      return dir('');
    }})()"""


@test
def a_dropped_folder_becomes_a_playlist():
    """The pictures of a folder and its sub-folders, in the order of their names; other files are left out."""
    notes = os.path.join(TMP, "notes.txt")
    with open(notes, "w") as f:
        f.write("not a picture")
    files = {"p10.png": image("icon_star_white.png"), "p9.png": image("photo_apple.png"), "notes.txt": notes,
             "more/p2.png": image("pixel_mushroom16.png")}
    with page() as (b, m):
        ready(b)
        old = m.presets()
        assert b.eval("[...document.querySelectorAll('#create button')].some(e => e.textContent == 'Choose a folder')")
        b.eval(f"document.ondrop({{ type: 'drop', preventDefault() {{ }}, dataTransfer: {{ items: [{{ webkitGetAsEntry: () => {folder_entries(files)} }}], files: [] }} }})")
        seen = []

        def done():
            s = text(b, BATCH)
            if s and s not in seen:
                seen.append(s)
            return b.eval(BATCH_DONE)
        until(done, "the batch ends", 120)
        assert seen[:3] == ["Picture 1 of 3: p2.png", "Picture 2 of 3: p9.png", "Picture 3 of 3: p10.png"], seen
        assert seen[-1].startswith("3 of 3 pictures are saved as presets. The panel plays them as the playlist Batch "), seen
        s = m.state()
        new = {k: p for k, p in s["presets"].items() if k not in old}
        single = [p["n"] for k, p in sorted(new.items(), key=lambda x: int(x[0])) if "playlist" not in p]
        assert single == ["p2", "p9", "p10"], single
        assert sum("playlist" in p for p in new.values()) == 1
        # every picture was on the panel for its try-out (T) before its preset was shown (A); the last A is the playlist
        posts = [e.get("body") for e in s["log"] if e["method"] == "POST" and e["path"].startswith("/json/state")]
        marks = "".join("T" if "transition" in p else "A" if set(p) == {"ps"} else "" for p in posts if isinstance(p, dict))
        assert marks == "TATATAA", marks
        assert not frozen(m)


@test
def a_batch_takes_fifty_pictures_at_most():
    with page() as (b, m):
        ready(b)
        with open(image("icon_star_white.png"), "rb") as f:
            png = base64.b64encode(f.read()).decode()
        old = m.presets()
        b.eval(f"""(() => {{ const dt = new DataTransfer(), d = Uint8Array.from(atob({json.dumps(png)}), c => c.charCodeAt(0));
          for (let i = 0; i < 53; i++) dt.items.add(new File([d], 'n' + i + '.png', {{ type: 'image/png' }}));
          UI.take(dt.files); }})()""")
        wait_text(b, "Only the first 50 of 53 pictures are used")
        b.wait_for("!document.querySelector('#batch').hidden", 10)
        assert text(b, BATCH).startswith("Picture 1 of 50: n0.png"), text(b, BATCH)
        b.wait_for("!!document.querySelector('#batch button').offsetParent", 15)   # the Create screen opens for the batch
        press(b, "Cancel", "#batch")
        b.wait_for(BATCH_DONE, 30)
        assert text(b, BATCH).startswith("Stopped. ") and " of 50 pictures are saved as presets." in text(b, BATCH), text(b, BATCH)
        assert len(m.presets()) - len(old) <= 2 and not frozen(m), list(m.presets())


@test
def edit_starts_on_what_the_preset_has():
    """Editing a preset preselects the effect it has now; a preset without an effect starts on No effect."""
    chosen = "[...document.querySelectorAll('#rel .card, #close .card')].filter(e => e.ariaPressed == 'true').map(e => e.querySelector('b').textContent)"
    with page() as (b, m):
        ready(b)
        for pick, pid in ((lambda names: [n for n in names if n != "No effect"][-1], 4), (lambda names: "No effect", 5)):
            load(b, "icon_heart_black.png")
            b.wait_for(IDLE, 60)
            names = b.eval("[...document.querySelectorAll('#rel .card b')].map(e => e.textContent)")
            name = pick(names)
            assert name != names[0], names
            b.eval(f"document.querySelectorAll('#rel .card')[{names.index(name)}].click()")
            assert f"Saved as preset {pid}" in save(b)
            press(b, "Presets", "#top")
            b.wait_for(f"document.querySelectorAll('#plist .pre').length == {pid}")
            press(b, "Edit", f"#plist .pre:nth-child({pid})")
            b.wait_for(LOADED, 30)
            assert b.eval(chosen) == [name], (b.eval(chosen), name)
            assert text(b, "#save") == "Save changes"
            b.wait_for(IDLE, 60)
            # saving again without touching anything keeps the effect
            before = [x.get("fx") for x in m.presets()[str(pid)]["seg"] if x.get("stop") != 0]
            assert f"Saved as preset {pid}" in save(b)
            assert [x.get("fx") for x in m.presets()[str(pid)]["seg"] if x.get("stop") != 0] == before


# ---- 11. errors ----
@test
def error_not_a_picture():
    a, c = os.path.join(TMP, "notes.txt"), os.path.join(TMP, "broken.png")
    for p in (a, c):
        with open(p, "wb") as f:
            f.write(b"this is not a picture")
    with page() as (b, m):
        ready(b)
        drop_file(b, "#tiles", a)
        wait_text(b, "That is not a picture file")
        drop_file(b, "#tiles", c)
        wait_text(b, "broken.png is not a picture this browser can read")
        assert b.eval("document.querySelector('#work').hidden")
        load(b, "icon_star_white.png")


@test
def error_storage_full():
    with page() as (b, m):
        ready(b)
        load(b, "icon_star_white.png")
        m.set(free_blocks=5)
        wait_text(b, "Storage 235/240 blocks")
        before = m.files(), m.presets()
        msg = save(b)
        assert "Not enough storage" in msg and b.eval("document.querySelector('#msg').className") == "bad", msg
        assert (m.files(), m.presets()) == before
        m.set(free_blocks=None)
        wait_text(b, "Storage 4/240 blocks")
        # The device refuses the upload although there is room: told, nothing half done.
        m.set(fail_next={"path": "/upload", "status": 500, "times": 9})
        msg = save(b)
        assert "HTTP 500" in msg and (m.files(), m.presets()) == before, msg
        m.set(fail_next=None)
        msg = save(b)
        assert "Saved as preset 4" in msg, msg


@test
def error_device_offline_and_back():
    with page() as (b, m):
        ready(b)
        wait_text(b, "Connected")
        m.set(offline_ms=11000)
        b.wait_for("document.querySelector('#stat').textContent.includes('Connection lost')", 14)
        assert b.eval("document.querySelector('#dev').className") == "off"
        b.wait_for("document.querySelector('#stat').textContent.includes('Connected')", 20)
        t = b.eval("Dev.live.t")
        b.wait_for(f"Dev.live.t > {t}", 10)
        press(b, "Power: on", "#side")
        until(lambda: not m.state()["state"]["on"], "the power button works again")


# ---- 12. layout ----
# ---- the hosted page ----
def hosted(setup=True, **kw):
    """The hosted page on a fake USB port (tests/fake_serial.js). The mock only serves the page and lends
    the fake its state and info."""
    if not SITE:
        raise AssertionError("the hosted page was not built; run without --page")
    with open(os.path.join(ROOT, "tests", "fake_serial.js"), encoding="utf-8") as f:
        fake = f.read()
    return session(page=SITE, store={"p.setup": True} if setup else None,
                   init=lambda m: f"window.__FAKE_SI = {json.dumps(m.http.get(m.url + '/json/si', timeout=5).json())};\n{fake}", **kw)


REPO = "https://github.com/williamqwu/automatrix-wled"


def links(b, sel):
    return b.eval(f"[...document.querySelectorAll('{sel} a')].map(a => a.getAttribute('href')).join(' ')").split()


@test
def hosted_page_first_screen():
    """The hosted page opens on a screen of its own: what the page is, the complete way first, what the
    two ways from here cannot do, and the way to Party."""
    with hosted() as (b, m):
        wait_text(b, "Connect over USB")
        s = text(b, "#land")
        for words in ("Automatrix for WLED", "Get a tuned preset for your 16×16 LED panel", "On your panel everything works", "automatrix.htm.gz",
                      "http://<device>/automatrix.htm", "Here, over USB limited", "Still pictures only, saved without an effect",
                      "Here, with the address limited", "There is no live preview", "A drawing game for the same panel"):
            assert words in s.replace("\n", " "), f"{words!r} is not on the first screen: {s}"
        # The way back to the repository. The headings that the links name must exist in the README, or they end at its top.
        got = links(b, "#land")
        for want in (REPO + "#quick-start", REPO + "/releases/latest", REPO + "#ways-to-connect", REPO + "/blob/main/docs/PARTY.md", "party.html"):
            assert want in got, f"no link to {want}: {got}"
        with open(os.path.join(ROOT, "README.md"), encoding="utf-8") as f:
            heads = {re.sub(r"[^\w -]", "", h).strip().lower().replace(" ", "-") for h in re.findall(r"^#+ (.*)$", f.read(), re.M)}
        assert {"quick-start", "ways-to-connect"} <= heads, sorted(heads)
        assert os.path.exists(os.path.join(ROOT, "docs", "PARTY.md"))
        assert links(b, "#top") == ["party.html", REPO], links(b, "#top")
        # The sample is a picture next to what the panel makes of it: lit LEDs on black, worked out by the page's own steps.
        lit = b.eval("""(() => { const c = document.querySelector('.fig .led'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let lit = 0, dark = 0; for (let i = 0; i < d.length; i += 4) d[i] + d[i + 1] + d[i + 2] > 200 ? lit++ : dark++; return [lit, dark]; })()""")
        assert lit[0] > 2000 and lit[1] > lit[0], f"the sample on the panel: {lit} lit and dark points"
        fits(b, 1280, "the first screen")
        # An address that does not answer brings the screen back with the reason, where the address is asked.
        b.eval("document.querySelector('#land input').value = '127.0.0.1:9'; document.querySelector('#land form button').click()")
        wait_text(b, "Cannot reach a WLED device at 127.0.0.1:9", 60)
        assert text(b, "#land form button") == "Retry" and b.eval("document.querySelector('#land input').value") == "127.0.0.1:9"


@test
def hosted_page_first_screen_on_a_phone():
    with hosted(size=(390, 780), mobile=True, dark=True, lang="zh") as (b, m):
        b.wait_for("!!document.querySelector('#land')")
        fits(b, 390, "the first screen")
        shot(b, "e2e-390-dark-hosted", full=True)
        assert "Automatrix for WLED" in text(b, "#land h1")
        left = b.eval("JSON.stringify([...document.querySelectorAll('#land *')].filter(e => e.children.length == 0 && /^[A-Za-z ,.'’:;-]{12,}$/.test(e.textContent.trim())).map(e => e.textContent.trim()))")
        assert json.loads(left) == ["Automatrix for WLED"], f"left in English: {left}"


@test
def hosted_page_sample_mode():
    """Without a panel the steps can be tried with the sample. Nothing claims to be a panel: no live view,
    no try-out, no measurement, and Save hands the picture over as a file."""
    with hosted(setup=False) as (b, m):
        wait_text(b, "Try it with this sample")
        b.click("#demo")
        b.wait_for(LOADED, 30)
        assert view(b) == "create" and not b.eval("document.querySelector('#dlg').open"), "the stand-in panel asks no set-up questions"
        s = text(b, "#lim")
        assert "Sample mode: no panel is connected." in s and "Save downloads the 16×16 picture" in s, s
        assert links(b, "#lim") == [REPO + "#quick-start", REPO + "#ways-to-connect", "#"], links(b, "#lim")
        gone = b.eval("['#side', '#stat', '#try', '#rb', '#pid', '.tab[value=monitor]'].filter(q => document.querySelector(q).offsetParent).join()")
        assert gone == "", f"shown without a panel: {gone}"
        assert b.eval("[...document.querySelectorAll('.tab')].filter(e => e.offsetParent).map(e => e.value).join()") == "create"
        assert text(b, "#sum").startswith("Pixel art · Standard · "), text(b, "#sum")
        assert len(b.eval("[...document.querySelectorAll('#rel .card b')].map(e => e.textContent)")) >= 3
        # a style and a slider work as they do on a panel
        b.eval("[...document.querySelectorAll('#sty .card')].find(e => e.textContent.startsWith('Silhouette')).click()")
        b.wait_for("document.querySelector('#sum').textContent.startsWith('Silhouette')", 10)
        b.eval("window.__files = []; download = (blob, name) => { __files.push([name, blob.size, blob.type]); }")
        b.click("#save")
        b.wait_for("document.querySelector('#msg').textContent != '' && document.querySelector('#msg').textContent != 'Saving…'", 20)
        assert text(b, "#msg").startswith("Nothing is connected, so nothing was saved to a panel. The 16×16 picture was downloaded as sample.gif"), text(b, "#msg")
        f = b.eval("__files")
        assert len(f) == 1 and f[0][0] == "sample.gif" and f[0][1] > 60 and f[0][2] == "image/gif", f
        fits(b, 1280, "the sample mode")
        # the questions about the real panel are still to be asked
        assert b.eval("localStorage.getItem('am.p.setup')") == "false"
        b.eval("[...document.querySelectorAll('#lim a')].pop().click()")
        wait_text(b, "Try it with this sample")


@test
def hosted_page_says_what_it_cannot_do():
    with hosted() as (b, m):
        wait_text(b, "Connect over USB")
        press(b, "Connect over USB")
        ready(b)
        s = text(b, "#lim")
        assert "functionality is limited" in s and "without its effect" in s, s
        assert links(b, "#lim") == [REPO + "#quick-start", REPO + "#ways-to-connect", "#"], links(b, "#lim")
        assert b.eval("[...document.querySelectorAll('.tab')].map(e => e.value).join()") == "monitor,create", "the tabs over USB"
        # the way to the drawing game, which has a hosted page of its own
        assert "party.html" in links(b, "#top"), links(b, "#top")
        fits(b, 1280, "the hosted page over USB")


@test
def hosted_page_switches_presets_by_number():
    fake = lambda b, what: b.eval(f"__fake.{what}")
    shown = lambda b: [int(b.eval("document.querySelector('#pno').value")), fake(b, "port.state.ps"), text(b, "#pmsg")]
    idle = lambda b: b.wait_for("!document.querySelector('#psw button:disabled')")
    with hosted() as (b, m):
        wait_text(b, "Connect over USB")
        press(b, "Connect over USB")
        ready(b)
        assert shown(b)[:2] == [1, 1], shown(b)
        # the next preset is the next number that has one: 2, then 5 after two that are empty
        for want in (2, 5):
            idle(b)
            b.click("#side button[aria-label='Next preset']")
            until(lambda: shown(b) == [want, want, ""], f"preset {want} after Next: {shown(b)}")
        idle(b)
        b.click("#side button[aria-label='Previous preset']")
        until(lambda: shown(b) == [2, 2, ""], f"preset 2 after Previous: {shown(b)}")
        idle(b)
        assert "Showing: preset #2" in text(b, "#now") or until(lambda: "preset #2" in text(b, "#now"), "the side panel names the preset")
        # a number without a preset changes nothing and says so
        b.eval("document.querySelector('#pno').value = 9")
        press(b, "Show", "#side")
        until(lambda: "no preset 9" in text(b, "#pmsg"), f"the message for an empty number: {shown(b)}")
        idle(b)
        assert fake(b, "port.state.ps") == 2
        # nothing above 5 within twelve numbers
        b.eval("document.querySelector('#pno').value = 5")
        press(b, "Show", "#side")
        until(lambda: shown(b)[1] == 5, "preset 5")
        idle(b)
        b.click("#side button[aria-label='Next preset']")
        until(lambda: "No preset found" in text(b, "#pmsg"), "the message at the end of the search", 30)
        idle(b)
        assert fake(b, "port.state.ps") == 5
        # the numbers that were found are offered as buttons
        assert b.eval("[...document.querySelectorAll('#pknown button')].map(e => e.textContent)") == ["2", "5"]
        press(b, "2", "#pknown")
        until(lambda: shown(b)[1] == 2, "a known preset by its button")
        idle(b)
        # a picture saved from here goes to the number after the highest known one and is remembered by name
        load(b, "icon_heart_black.png")
        assert b.eval("document.querySelector('#pid').value") == "6"
        b.eval("document.querySelector('#nm').value = 'Heart'")
        b.wait_for(IDLE, 60)
        assert "Saved as preset 6" in save(b), text(b, "#msg")
        p = fake(b, "presets[6]")
        assert p["n"] == "Heart" and p["o"] and len(p["seg"][0]["i"]) > 10, p
        assert b.eval("[...document.querySelectorAll('#pknown button')].map(e => e.textContent)") == ["2", "5", "6 Heart"]
        assert b.eval("document.querySelector('#pid').value") == "7"
        press(b, "6 Heart", "#pknown")
        until(lambda: fake(b, "port.state.ps") == 6, "the saved preset by its button")
        until(lambda: "preset Heart" in text(b, "#now"), "the side panel names the saved preset")
        # a number that holds a preset is shown and asked about before it is replaced. The question waits
        # for a search that is under way: asked at once, each of the two would read the other's answer,
        # and the search would drop a preset that is there from the list.
        idle(b)
        b.eval("document.querySelector('#pid').value = 2")
        press(b, "5", "#pknown")
        b.click("#save")
        b.wait_for("document.querySelector('#dlg').open", 20)
        assert "Replace preset 2?" in text(b, "#dlg h2") and "the panel shows it now" in text(b, "#dlg"), text(b, "#dlg")
        assert fake(b, "port.state.ps") == 2, "the preset in question is not on the panel"
        press(b, "Cancel", "#dlg")
        b.wait_for("document.querySelector('#msg').className == 'bad'", 20)
        assert text(b, "#msg") == "Not saved. Choose another preset number." and fake(b, "presets[2]") == {"n": "Two"}, (text(b, "#msg"), fake(b, "presets[2]"))
        assert b.eval("[...document.querySelectorAll('#pknown button')].map(e => e.textContent)") == ["2", "5", "6 Heart"], "a search and a save crossed"
        assert shown(b)[0] == 5, shown(b)
        b.wait_for("!document.querySelector('#save').disabled")
        b.click("#save")
        b.wait_for("document.querySelector('#dlg').open", 20)
        press(b, "Replace", "#dlg")
        b.wait_for("document.querySelector('#msg').className == 'ok'", 40)
        assert "Saved as preset 2" in text(b, "#msg") and fake(b, "presets[2].n") == "Heart", text(b, "#msg")
        # after a save the next free number is offered, and a free number is not asked about
        assert b.eval("document.querySelector('#pid').value") == "7", b.eval("[document.querySelector('#pid').value, JSON.stringify(Dev.presets), document.querySelector('#msg').textContent].join(' | ')")
        assert "Saved as preset 7" in save(b) and not b.eval("document.querySelector('#dlg').open")
        assert fake(b, "presets[7].n") == "Heart"
        # the browser still knows them after a reload
        b.open(m.url + "/automatrix.htm")
        wait_text(b, "Connect over USB")
        press(b, "Connect over USB")
        ready(b)
        assert b.eval("[...document.querySelectorAll('#pknown button')].map(e => e.textContent)") == ["2 Heart", "5", "6 Heart", "7 Heart"]


def fits(b, width, where):
    # Phones widen the layout when something sticks out, so compare with the real width, not with innerWidth.
    w = b.eval("Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)")
    if w > width:
        out = b.eval(f"[...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > {width} + 1)"
                     ".slice(0, 5).map(e => e.tagName + '#' + e.id + '.' + e.className)")
        raise AssertionError(f"{where} at {width} px is {w} px wide: {out}")


@test
def layout_narrow_and_dark():
    for width, dark in ((390, True), (360, False)):
        with page(size=(width, 780), mobile=True, dark=dark) as (b, m):
            tag = f"e2e-{width}-{'dark' if dark else 'light'}"
            ready(b)
            b.wait_for("document.querySelectorAll('#log span').length > 0 && document.querySelectorAll('#about span').length > 4")
            until(lambda: mon_tile(b, 7)[1].split()[0].isdigit(), "the live picture in the tiles", 15)
            fits(b, width, "Monitor")
            inside = b.eval("[...document.querySelectorAll('#tiles .tile, #lists .box')].map(e => [e.scrollWidth, e.clientWidth])")
            assert all(a <= c for a, c in inside), f"something sticks out of a monitor box at {width} px: {inside}"
            cols = b.eval("new Set([...document.querySelectorAll('#tiles .tile')].map(e => e.getBoundingClientRect().left)).size")
            assert cols == 2, f"{cols} columns of tiles at {width} px"
            shot(b, tag + "-monitor", full=True)
            load(b, "avatar_cat.png")
            b.eval("document.querySelector('#more').open = true")
            fits(b, width, "Create")
            shot(b, tag + "-create", full=True)
            settings(b)
            fits(b, width, "Settings")
            d = b.eval("(d => [d.scrollWidth, d.clientWidth, d.getBoundingClientRect().right])(document.querySelector('#dlg'))")
            assert d[0] <= d[1] and d[2] <= width, f"Settings dialog at {width} px: {d}"
            shot(b, tag + "-settings")
            press(b, "Close", "#dlg")
            press(b, "Presets", "#top")
            b.wait_for("document.querySelectorAll('#plist .pre').length == 3")
            fits(b, width, "Presets")
            shot(b, tag + "-presets", full=True)
            bg = b.eval("getComputedStyle(document.body).backgroundColor.match(/\\d+/g).slice(0, 3).map(Number)")
            assert (max(bg) < 60) == dark, f"page background {bg}, dark = {dark}"


def main():
    global PAGE, SITE, TMP
    sys.stdout.reconfigure(errors="backslashreplace")
    args = sys.argv[1:]
    if "-h" in args or "--help" in args:
        print(__doc__)
        return 0
    source = None
    if "--page" in args:
        i = args.index("--page")
        source = args[i + 1]
        del args[i:i + 2]
    todo = [f for f in TESTS if not args or any(a in f.__name__ for a in args)]
    if not todo:
        sys.exit("no such test; there are: " + ", ".join(f.__name__ for f in TESTS))
    if not source:
        build()
        source = os.path.join(ROOT, "dist", "automatrix.htm")
    failed, begin = [], time.time()
    with tempfile.TemporaryDirectory() as TMP:
        PAGE = os.path.join(TMP, "page.htm")
        shutil.copy(source, PAGE)
        # The Chinese dictionary is a file next to the page; the mock serves it from there.
        words = os.path.join(os.path.dirname(os.path.abspath(source)), "automatrix-zh.js")
        if os.path.exists(words):
            shutil.copy(words, TMP)
        site = os.path.join(os.path.dirname(os.path.abspath(source)), "site", "index.html")
        if os.path.exists(site):
            SITE = os.path.join(TMP, "site.htm")
            shutil.copy(site, SITE)
        for f in todo:
            t0 = time.time()
            try:
                f()
                print(f"ok    {f.__name__}  ({time.time() - t0:.0f} s)", flush=True)
            except Exception as e:
                failed.append(f.__name__)
                at = [x for x in traceback.extract_tb(e.__traceback__) if x.filename == os.path.abspath(__file__)][-1]
                print(f"FAIL  {f.__name__}, line {at.lineno}: {type(e).__name__}: {e}", flush=True)
                last = os.path.join(ROOT, "tests", "out", "failure.png")
                if os.path.exists(last):
                    os.replace(last, os.path.join(ROOT, "tests", "out", f"failure-{f.__name__}.png"))
    print(f"{len(todo) - len(failed)}/{len(todo)} passed in {time.time() - begin:.0f} s"
          + (f", FAILED: {', '.join(failed)}" if failed else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
