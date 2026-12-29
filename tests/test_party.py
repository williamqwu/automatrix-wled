#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""End-to-end tests of the Party page: the built page in a headless browser against the mock device.

    python tests/test_party.py                build, run everything
    python tests/test_party.py score timer    only tests whose name contains one of the words

The page is tested the way it is installed: as a file in the mock's own storage, opened from the mock's
address, at the size of a phone. Every test gets its own mock and its own browser profile, and also fails
when the page throws an uncaught exception or writes to console.error. Exit code 0 or 1.
"""
import base64, gzip, hashlib, io, json, os, shutil, sys, tempfile, time, traceback

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e_lib import ROOT, build, session, shot, strict_check, wait_text  # noqa: E402

sys.path.insert(0, os.path.join(ROOT, "tools"))
import build as builder  # noqa: E402
import jsrun  # noqa: E402

TESTS = []
FILES = {}                      # the built files, read once: a rebuild cannot disturb a run
TMP = None
RED, GREEN, WHITE, OFF = (255, 0, 0), (0, 255, 0), (255, 255, 255), (0, 0, 0)
BLUE, ORANGE = (0, 60, 255), (255, 96, 0)


def test(f):
    TESTS.append(f)
    return f


# ---- helpers ----
def party(**kw):
    """The complete page, stored on the mock as the install guide says, on a phone. The mock gets
    `before`: what the panel showed before the page was opened."""
    kw.setdefault("size", (390, 800))
    kw.setdefault("mobile", True)

    def files(m):
        m.before = showing(m)
        return {"party.htm.gz": FILES["party.htm.gz"]}
    return session(page=FILES["core"], path="/party.htm", files=files, **kw)


def ready(b):
    b.wait_for("!!document.querySelector('#pad') && !!document.querySelector('#acts button')", 30)


def until(fn, what, timeout=10):
    end = time.time() + timeout
    while True:
        v = fn()
        if v:
            return v
        assert time.time() < end, f"timeout: {what}"
        time.sleep(0.05)


def text(b, sel):
    return b.eval(f"(document.querySelector({json.dumps(sel)}) || {{}}).innerText || ''")


def point(b, cx, cy, cells=16):
    r = b.eval("(() => { const r = document.querySelector('#pad').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()")
    return {"x": r[0] + (cx + .5) * r[2] / cells, "y": r[1] + (cy + .5) * r[3] / cells}


def stroke(b, cells, grid=16):
    """Draw with the mouse through the given cells: press on the first, move, release on the last."""
    b.cmd("Input.dispatchMouseEvent", {"type": "mousePressed", "button": "left", "clickCount": 1, **point(b, *cells[0], grid)})
    for c in cells[1:]:
        b.cmd("Input.dispatchMouseEvent", {"type": "mouseMoved", "button": "left", "buttons": 1, **point(b, *c, grid)})
    b.cmd("Input.dispatchMouseEvent", {"type": "mouseReleased", "button": "left", "clickCount": 1, **point(b, *cells[-1], grid)})
    b.pump(0.05)


def ink(b, n):
    b.eval(f"document.querySelectorAll('#ink button')[{n}].click()")


def frame(m):
    """What the panel shows: a list of 256 (r, g, b)."""
    f = bytes.fromhex(m.state()["frame"])
    return [tuple(f[i:i + 3]) for i in range(0, len(f), 3)]


def layer(m):
    """What the picture layer holds, or None when there is none."""
    s = [s for s in m.state()["segments"] if s["id"] == 1 and "px" in s]
    if not s:
        return None
    f = bytes.fromhex(s[0]["px"])
    return [tuple(f[i:i + 3]) for i in range(0, len(f), 3)]


def lit(px):
    return [i for i, c in enumerate(px or []) if c != OFF]


def seg(m, i):
    return next((s for s in m.state()["state"]["seg"] if s["id"] == i), None)


def idle(m):
    """Nobody draws: an effect plays behind an empty picture layer."""
    s0, px = seg(m, 0), layer(m)
    return bool(s0 and s0["fx"] != 0 and px is not None and not lit(px))


def word(b):
    """The word as the person who draws sees it: it is covered until it is tapped."""
    if b.eval("!document.querySelector('#word small') && !Party.quiz"):
        b.click("#word")
    return text(b, "#word b")


def score(b):
    return b.eval("[...document.querySelectorAll('#score b')].map(e => +e.textContent)")


def options(b, **kw):
    """Open Options, change switches by their id (o-<name>), close with Done."""
    b.click("#opt")
    b.wait_for("document.querySelector('#dlg').open")
    for k, v in kw.items():
        if isinstance(v, bool):
            b.eval(f"(() => {{ const e = document.querySelector('#o-{k}'); if (e.checked != {json.dumps(v)}) e.click(); }})()")
        else:
            b.eval(f"(() => {{ const e = document.querySelector('#o-{k}'); e.value = {json.dumps(str(v))}; "
                   "e.dispatchEvent(new Event('change', { bubbles: true })); })()")
    b.eval("document.querySelector('#dlg button[value=ok]').click()")
    b.wait_for("!document.querySelector('#dlg').open")


def phones(b, share=None, code=None):
    """Open "Several phones" (from Options, unless the page opened it by itself), choose, close."""
    if not b.eval("document.querySelector('#dlg').open && !!document.querySelector('#o-share')"):
        b.click("#opt")
        b.click("#o-phones")
    b.wait_for("!!document.querySelector('#o-share')")
    for sel, v in (("#o-share", share), ("#code", code)):
        if v is not None:
            b.eval(f"(() => {{ const e = document.querySelector('{sel}'); e.value = {json.dumps(str(v))}; e.dispatchEvent(new Event('change', {{ bubbles: true }})); }})()")
    b.eval("document.querySelector('#dlg button[value=ok]').click()")
    b.wait_for("!document.querySelector('#dlg').open")


class another_phone:
    """A second phone on the same mock: its own browser with its own memory."""
    def __init__(self, m):
        self.m = m

    def __enter__(self):
        self.b = jsrun.Browser(size=(390, 800), mobile=True)
        self.b.cmd("Page.addScriptToEvaluateOnNewDocument", {"source": "try { if (localStorage.getItem('am.lang') == null) localStorage.setItem('am.lang', '\"en\"'); } catch (e) {}"})
        self.b.open(self.m.url + "/party.htm")
        return self.b

    def __exit__(self, kind, *a):
        try:
            if kind is None:
                self.b.pump(0.1)
                strict_check(self.b)
        finally:
            self.b.close()


def row(y, xs):
    return [y * 16 + x for x in xs]


def showing(m):
    s = m.state()["state"]
    return {k: s[k] for k in ("on", "bri", "ps", "pl")}


def writes(m):
    """Requests that change what is stored on the device, other than installing the page itself."""
    return [e for e in m.state()["log"] if e["path"].startswith("/upload") and not str(e.get("file", "")).startswith(("party.htm", "lib/"))
            or "delete" in e["path"] or "/json/cfg" in e["path"] and e.get("method") == "POST" or "psave" in json.dumps(e.get("body") or "")]


def pixel_writes(m, path):
    """Logged requests on that path that write pixels."""
    out = []
    for e in m.state()["log"]:
        s = e.get("body").get("seg") if isinstance(e.get("body"), dict) else None
        if e["path"] == path and any(isinstance(x, dict) and "i" in x for x in (s if isinstance(s, list) else [s])):
            out.append(e)
    return out


# ---- P1: the drawing board ----
@test
def opens_on_a_drawing_board():
    with party() as (b, m):
        before = m.before
        ready(b)
        assert b.eval("document.querySelectorAll('#ink button').length") == 10
        assert b.eval("[...document.querySelectorAll('#acts button')].map(e => e.textContent).join()") == "Undo,Next"
        assert b.eval("document.querySelector('#word').hidden && document.querySelector('#time').hidden"), "no word and no clock unless asked for"
        assert b.eval("document.title") == "Party"
        until(lambda: idle(m), "a calm effect plays while nobody draws")
        s = m.state()
        assert s["state"]["ps"] != before["ps"] and seg(m, 1)["frz"] and seg(m, 1)["bm"] == 16, s["state"]["seg"]
        assert not s["live_client"], "the page must not ask for the live view"
        assert s["info"]["leds"]["pwr"] < 850 * 0.93, s["info"]["leds"]
        shot(b, "party-open")
        assert not writes(m), writes(m)


@test
def a_stroke_appears_on_the_panel():
    with party() as (b, m):
        ready(b)
        until(lambda: idle(m), "idle first")
        files, presets, slow = m.files(), m.presets(), len(pixel_writes(m, "/json/state"))
        stroke(b, [(2, 2), (11, 2)])
        want = [2 * 16 + x for x in range(2, 12)]
        until(lambda: lit(frame(m)) == want, f"the stroke on the panel: {lit(frame(m))}")
        assert all(frame(m)[i] == RED for i in want)
        assert seg(m, 0)["fx"] == 0, "nothing plays behind a drawing"
        ink(b, 3)
        stroke(b, [(5, 0), (5, 9)])
        until(lambda: frame(m)[5 * 16 + 5] == GREEN and frame(m)[2 * 16 + 5] == GREEN, "the second stroke lies over the first")
        assert len(lit(frame(m))) == 19
        b.click("#undo")
        until(lambda: lit(frame(m)) == want and frame(m)[2 * 16 + 5] == RED, "undo takes the last stroke off the panel")
        ink(b, 9)
        stroke(b, [(2, 2), (4, 2)])
        until(lambda: lit(frame(m)) == want[3:], "black erases")
        # strokes travel through the socket, a few changed LEDs at a time, and nothing is stored
        px = pixel_writes(m, "/ws")
        assert len(px) >= 4 and all(len(json.dumps(e["body"])) < 900 for e in px), px
        assert len(pixel_writes(m, "/json/state")) == slow, "once the socket is open, no stroke goes the slow way"
        assert m.files() == files and m.presets() == presets and not writes(m)
        shot(b, "party-drawing")


@test
def touch_shows_the_spot_under_the_finger():
    with party() as (b, m):
        ready(b)
        p = point(b, 8, 8)
        b.cmd("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [p]})
        b.pump(0.1)
        assert not b.eval("document.querySelector('#lens').hidden"), "the enlarged view is shown while a finger is down"
        r = b.eval("(() => { const r = document.querySelector('#lens').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })()")
        assert r[3] < p["y"] - 10 and r[0] >= 0 and r[2] <= 390, f"above the finger and on the screen: {r}, finger {p}"
        b.cmd("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [point(b, 12, 8)]})
        b.cmd("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        b.pump(0.1)
        assert b.eval("document.querySelector('#lens').hidden")
        until(lambda: lit(frame(m)) == [8 * 16 + x for x in range(8, 13)], f"a finger draws: {lit(frame(m))}")
        # a second finger does not start a second stroke
        assert b.eval("Party.game.strokes.length") == 1


@test
def next_clears_and_keeps_the_drawing_on_the_phone():
    with party() as (b, m):
        ready(b)
        stroke(b, [(1, 1), (6, 6)])
        until(lambda: len(lit(frame(m))) == 6, "drawn")
        b.click("#next")
        until(lambda: idle(m), "back to the calm effect")
        assert b.eval("Party.pics.length") == 1 and b.eval("Party.game.strokes.length") == 0
        assert b.eval("Party.pics[0].h.length") == 256 * 6
        # an empty board is not a drawing
        b.click("#next")
        b.pump(0.3)
        assert b.eval("Party.pics.length") == 1
        assert not writes(m)


@test
def the_panel_is_given_back():
    with party() as (b, m):
        before = m.before
        assert before["ps"] > 0, before
        ready(b)
        stroke(b, [(3, 3), (9, 3)])
        until(lambda: len(lit(frame(m))) == 7, "drawn")
        # the page is loaded again in the middle of a drawing: the drawing is still there, on both sides
        b.open(m.url + "/party.htm")
        ready(b)
        assert b.eval("Party.game.strokes.length") == 1
        until(lambda: len(lit(frame(m))) == 7 and seg(m, 0)["fx"] == 0, "the drawing is on the panel again")
        # and the page still knows what the panel showed before the party
        b.click("#opt")
        b.click("#o-end")
        until(lambda: showing(m) == before, f"the preset from before the party: {showing(m)}")
        wait_text(b, "shows again what it showed before")
        assert not seg(m, 0)["frz"] and not any(s.get("frz") for s in m.state()["state"]["seg"])
        # drawing again takes the panel again, and closing the page gives it back
        stroke(b, [(0, 0), (0, 4)])
        until(lambda: len(lit(frame(m))) == 12, f"both strokes after taking the panel again: {lit(frame(m))}")
        b.open("about:blank")
        until(lambda: showing(m) == before, f"closing the page gives the panel back: {showing(m)}")
        assert not writes(m)


@test
def brightness_follows_the_picture():
    with party() as (b, m):
        ready(b)
        until(lambda: idle(m), "idle")
        cap = m.state()["state"]["bri"]
        assert 40 < cap < 128, cap
        stroke(b, [(0, 0), (9, 0)])
        until(lambda: len(lit(frame(m))) == 10, "a small drawing")
        assert m.state()["state"]["bri"] == cap, "a small drawing keeps the starting brightness"
        ink(b, 8)
        seen = [cap]
        for y in range(1, 12):
            stroke(b, [(0, y), (15, y)])
            b.pump(0.15)
            s = m.state()
            seen.append(s["state"]["bri"])
            assert s["info"]["leds"]["pwr"] < 850 * 0.94, f"row {y}: {s['info']['leds']}"
        assert seen == sorted(seen, reverse=True) and seen[-1] < cap / 3, f"only down, and well down: {seen}"
        wait_text(b, "The panel dims as the picture fills up")
        low = seen[-1]
        for _ in range(11):
            b.click("#undo")
        b.pump(0.4)
        assert m.state()["state"]["bri"] == low, "it does not go up again within a drawing"
        b.click("#next")
        until(lambda: idle(m), "idle")
        stroke(b, [(4, 4), (8, 4)])
        until(lambda: m.state()["state"]["bri"] == cap, "the next drawing starts bright again")


@test
def a_panel_that_somebody_changed_is_taken_back():
    with party() as (b, m):
        ready(b)
        stroke(b, [(2, 5), (8, 5)])
        until(lambda: len(lit(frame(m))) == 7, "drawn")
        b.pump(2.6)
        m.http.post(m.url + "/json/state", json={"ps": 2}, timeout=5)
        until(lambda: showing(m)["ps"] == 2, "somebody picked a preset")
        until(lambda: b.eval("Stage.lost"), "the page notices")
        b.pump(0.5)
        assert showing(m)["ps"] == 2, "and does not fight for the panel"
        stroke(b, [(2, 7), (8, 7)])
        until(lambda: len(lit(frame(m))) == 14 and seg(m, 1)["bm"] == 16, f"the next stroke brings the whole drawing back: {lit(frame(m))}")


@test
def what_the_device_drops_is_sent_again():
    # the firmware now and then ignores a message on the socket and says nothing of it
    with party() as (b, m):
        ready(b)
        stroke(b, [(1, 1), (5, 1)])
        until(lambda: len(lit(frame(m))) == 5, "drawn")
        b.pump(2.4)
        # the dots of the next stroke are lost on the way: they arrive when the picture has come to rest
        m.set(drop_ws=1)
        t0 = time.time()
        stroke(b, [(1, 3), (5, 3)])
        b.pump(0.15)
        assert len(lit(layer(m))) < 10, "the mock dropped nothing"
        until(lambda: len(lit(layer(m))) == 10, f"the lost dots arrive: {lit(layer(m))}", 3)
        assert time.time() - t0 < 1.5, f"made up for after {time.time() - t0:.1f} s"
        b.pump(2.4)
        # everything is lost for a second, the first repeat too: the second one brings the picture
        m.set(drop_ws=99)
        t0 = time.time()
        stroke(b, [(1, 5), (5, 5)])
        b.pump(1.0)
        assert len(lit(layer(m))) == 10, lit(layer(m))
        m.set(drop_ws=0)
        until(lambda: len(lit(layer(m))) == 15, f"the second repeat brings them: {lit(layer(m))}", 4)
        assert 1.5 < time.time() - t0 < 3.5, f"after {time.time() - t0:.1f} s"
        b.pump(2.0)
        # the same for the layers: Next asks for the effect of the pause, and that message is lost
        m.set(drop_ws=1)
        b.click("#next")
        until(lambda: idle(m), f"the effect of the pause plays all the same: {seg(m, 0)}", 3)
        assert not b.errors, b.errors


@test
def an_outage_loses_nothing():
    with party() as (b, m):
        ready(b)
        stroke(b, [(1, 1), (5, 1)])
        until(lambda: len(lit(frame(m))) == 5, "drawn")
        # the network is away for a while; a stroke is drawn meanwhile
        m.set(offline_ms=3000)
        time.sleep(0.3)
        stroke(b, [(1, 3), (5, 3)])
        until(lambda: len(lit(layer(m) or [])) == 10, f"after the outage the drawing is complete: {lit(layer(m) or [])}", 30)
        # the device starts again: it shows its own preset, and nothing of ours is left
        m.http.post(m.url + "/json/state", json={"rb": True}, timeout=5)
        until(lambda: layer(m) is None, "the device restarted")
        until(lambda: len(lit(layer(m) or [])) == 10 and seg(m, 1)["bm"] == 16, f"after a restart the drawing comes back by itself: {lit(layer(m) or [])}", 30)
        b.click("#opt")
        b.click("#o-end")
        until(lambda: showing(m)["ps"] == m.before["ps"], f"and the panel is still given back: {showing(m)}")


# ---- P2: the three switches ----
@test
def words_are_given_only_when_asked_for():
    with party() as (b, m):
        ready(b)
        options(b, words="easy")
        # the word is for the person who draws: it is covered until that person taps it
        assert text(b, "#word") == "Tap to see your word", text(b, "#word")
        b.click("#word")
        w = text(b, "#word b")
        assert w.startswith("Draw: ") and len(w) > 7 and "Tap to change" in text(b, "#word"), text(b, "#word")
        easy = b.eval("Words.L.easy")
        assert w[6:] in easy and b.eval("Party.game.word") == w[6:], w
        b.click("#word")
        w2 = text(b, "#word b")
        assert w2 != w and w2[6:] in easy, f"a tap gives another word: {w2}"
        stroke(b, [(1, 1), (3, 3)])
        b.click("#next")
        assert text(b, "#word") == "Tap to see your word", "the next word is covered while the phone changes hands"
        w3 = word(b)
        assert w3 not in (w, w2), "the next drawing gets a new word"
        assert b.eval("Party.pics[0].w") == w2[6:], "the drawing remembers its word"
        # and it is covered again while the phone is shown around
        for sel in ("#o-pics", None):
            b.click("#opt")
            if sel:
                b.click(sel)
            assert text(b, "#word") == "Tap to see your word", f"the word shows behind {sel or 'Options'}"
            b.eval("document.querySelector('#dlg button[value=ok]').click()")
        assert word(b) == w3, "looking at it again does not change it"
        # the word is on the phone only
        assert all(not s.get("n") for s in m.state()["state"]["seg"]), "nothing of the word reaches the device"
        # own words
        b.click("#opt")
        assert b.eval("!document.querySelector('#mine').offsetParent"), "the field for own words shows before they are chosen"
        b.eval("(() => { const e = document.querySelector('#o-words'); e.value = 'mine'; e.dispatchEvent(new Event('change', { bubbles: true })); })()")
        assert b.eval("!!document.querySelector('#mine').offsetParent"), "no field for own words"
        b.eval("(() => { const e = document.querySelector('#mine'); e.value = 'the office printer\\n'; e.dispatchEvent(new Event('change', { bubbles: true })); })()")
        b.eval("document.querySelector('#dlg button[value=ok]').click()")
        assert word(b) == "Draw: the office printer"
        options(b, words="off")
        assert b.eval("document.querySelector('#word').hidden")
        assert not writes(m)


@test
def words_in_chinese():
    with party(lang="zh") as (b, m):
        ready(b)
        assert b.eval("[...document.querySelectorAll('#acts button')].map(e => e.textContent).join()") == "\u64a4\u9500,\u4e0b\u4e00\u5e45"
        options(b, words="easy")
        w = word(b)
        zh = b.eval("Words.L.easy.map(w => I18N.zh[w])")
        assert w.startswith("\u753b\uff1a") and w[2:] in zh, w
        shot(b, "party-zh")


@test
def the_timer_reminds_and_does_not_lock():
    with party() as (b, m):
        ready(b)
        options(b, timer=60)
        assert text(b, "#time") == "1:00"
        stroke(b, [(2, 2), (6, 2)])
        until(lambda: len(lit(frame(m))) == 5, "drawn")
        b.pump(1.2)
        assert text(b, "#time") in ("0:59", "0:58"), text(b, "#time")
        assert seg(m, 0)["col"][0] == [0, 0, 0], "no red before the last ten seconds"
        # seven seconds left
        b.eval("Party.game.t0 = Date.now() - 53000")
        until(lambda: seg(m, 0)["col"][0] == [255, 0, 0] and seg(m, 0)["fx"] == 0, f"the unlit part turns red: {seg(m, 0)}")
        v1 = seg(m, 0)["bri"]
        f = frame(m)
        assert f[2 * 16 + 2] == RED and f[0][0] > 0 and f[0][1] == 0 and f[0][2] == 0, f"the drawing stays, the rest glows red: {f[0]}, {f[34]}"
        assert b.eval("document.querySelector('#time').className") == "bad"
        b.pump(2.2)
        assert seg(m, 0)["bri"] > v1, "and gets redder"
        assert m.state()["info"]["leds"]["pwr"] < 850 * 0.94
        b.eval("Party.game.t0 = Date.now() - 59600")
        until(lambda: seg(m, 0)["col"][0] == [255, 255, 255], "the panel flashes at the end", 5)
        until(lambda: seg(m, 0)["col"][0] == [0, 0, 0], "and the drawing stands on black again", 5)
        assert text(b, "#time") == "0:00"
        # the board is not locked
        stroke(b, [(2, 4), (6, 4)])
        until(lambda: len(lit(frame(m))) == 10, "drawing goes on after the time is up")
        b.click("#next")
        until(lambda: idle(m), "idle")
        assert text(b, "#time") == "1:00", text(b, "#time")


@test
def score_is_one_tap_per_drawing():
    with party() as (b, m):
        ready(b)
        assert score(b) == [], "a score without the switch"
        options(b, score=True)
        # the score stands in the header; the buttons say what a tap does
        assert b.eval("[...document.querySelectorAll('#acts button')].map(e => e.textContent).join()") == "Undo,Blue +1,No point,Orange +1"
        assert score(b) == [0, 0]
        stroke(b, [(1, 1), (4, 1)])
        until(lambda: len(lit(frame(m))) == 4, "drawn")
        b.click("#team0")
        assert score(b) == [1, 0] and b.eval("Party.game.strokes.length") == 0 and b.eval("Party.pics.length") == 1
        # the panel shows two bars on their base lines: blue one high, orange none
        def bars():
            f = frame(m)
            return [sum(1 for y in range(16) if f[y * 16 + x] == c) for x, c in ((2, BLUE), (6, BLUE), (9, ORANGE), (13, ORANGE))]
        until(lambda: bars() == [2, 2, 1, 1], f"the score as bars: {bars()}")
        assert frame(m)[15 * 16 + 2] == BLUE and frame(m)[14 * 16 + 2] == BLUE and frame(m)[13 * 16 + 2] == OFF
        shot(b, "party-score")
        until(lambda: idle(m), "then the calm effect again", 8)
        b.click("#team1")
        b.click("#team1")
        assert score(b) == [1, 2]
        # a drawing that nobody guessed ends without a point
        stroke(b, [(1, 5), (4, 5)])
        b.click("#next")
        assert score(b) == [1, 2] and b.eval("Party.pics.length") == 2 and b.eval("Party.game.strokes.length") == 0
        # a long press takes a point back and is not a tap
        p = b.eval("(() => { const r = document.querySelector('#team1').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()")
        b.cmd("Input.dispatchMouseEvent", {"type": "mousePressed", "x": p[0], "y": p[1], "button": "left", "clickCount": 1})
        b.pump(0.8)
        b.cmd("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": p[0], "y": p[1], "button": "left", "clickCount": 1})
        b.pump(0.1)
        assert score(b) == [1, 1], score(b)
        # the score survives loading the page again
        b.open(m.url + "/party.htm")
        ready(b)
        assert score(b) == [1, 1]
        b.click("#opt")
        b.click("#o-reset")
        b.eval("document.querySelector('#dlg button[value=ok]').click()")
        assert score(b) == [0, 0]
        # without a score there is nothing to reset
        options(b, score=False)
        b.click("#opt")
        assert b.eval("!document.querySelector('#o-reset').offsetParent") and score(b) == []


@test
def undo_takes_next_back():
    """A tap on the wrong button: Undo brings the drawing back, on the phone and on the panel, with its
    word, and takes the point away again."""
    with party() as (b, m):
        ready(b)
        wait_text(b, "Draw here. The others guess what appears on the panel.")
        options(b, score=True, words="easy")
        w = word(b)
        stroke(b, [(1, 1), (4, 1)])
        ink(b, 3)
        stroke(b, [(1, 3), (6, 3)])
        until(lambda: len(lit(frame(m))) == 10, "drawn")
        want = lit(frame(m))
        b.click("#team1")
        assert score(b) == [0, 1] and b.eval("Party.pics.length") == 1 and b.eval("Party.game.strokes.length") == 0
        wait_text(b, "Undo brings the last drawing back.")
        b.click("#undo")
        assert score(b) == [0, 0] and b.eval("Party.pics.length") == 0 and b.eval("Party.game.strokes.length") == 2
        assert word(b) == w, "the drawing has its word again"
        until(lambda: lit(frame(m)) == want and seg(m, 0)["fx"] == 0, f"the drawing is on the panel again: {lit(frame(m))}")
        assert layer(m)[want[0]] == RED and layer(m)[want[-1]] == GREEN
        # from here Undo is what it was: it takes a stroke back
        b.click("#undo")
        until(lambda: len(lit(frame(m))) == 4, "Undo takes a stroke back")
        # the right button this time; a stroke of the next drawing ends what can be taken back
        b.click("#team0")
        assert score(b) == [1, 0] and b.eval("Party.pics.length") == 1
        stroke(b, [(8, 8), (10, 8)])
        b.click("#undo")
        assert score(b) == [1, 0] and b.eval("Party.pics.length") == 1 and b.eval("Party.game.strokes.length") == 0
        assert not writes(m)


@test
def a_quick_game_is_one_tap():
    with party() as (b, m):
        ready(b)
        b.click("#opt")
        # what belongs to further ways of playing is folded away until one of them is on
        assert b.eval("!document.querySelector('#o-more').open && !document.querySelector('#o-rule').checkVisibility()")
        b.click("#o-quick")
        b.wait_for("!document.querySelector('#dlg').open")
        assert b.eval("[Party.opt.words, Party.opt.timer, Party.opt.score].join()") == "easy,60,true"
        assert text(b, "#time") == "1:00" and score(b) == [0, 0] and word(b).startswith("Draw: ")
        assert b.eval("Words.L.easy.includes(Party.game.word)")
        options(b, rule="ink")
        b.click("#opt")
        assert b.eval("document.querySelector('#o-more').open && document.querySelector('#o-rule').checkVisibility()")


@test
def keys_on_a_computer():
    with party(size=(1100, 800), mobile=False) as (b, m):
        ready(b)
        key = lambda k: (b.cmd("Input.dispatchKeyEvent", {"type": "keyDown", "key": k, "text": k if len(k) == 1 else ""}),
                         b.cmd("Input.dispatchKeyEvent", {"type": "keyUp", "key": k}), b.pump(0.05))
        stroke(b, [(1, 1), (4, 1)])
        stroke(b, [(1, 3), (4, 3)])
        key("u")
        until(lambda: len(lit(frame(m))) == 4, "U is Undo")
        key("n")
        until(lambda: b.eval("Party.pics.length") == 1, "N is Next")
        options(b, score=True, words="easy")
        stroke(b, [(1, 1), (4, 1)])
        key("2")
        until(lambda: score(b) == [0, 1], "2 is the second team")
        key("w")
        w = text(b, "#word b")
        assert w.startswith("Draw: "), "W shows the word"
        key("w")
        assert text(b, "#word b") not in (w, "Tap to see your word"), "W changes the word"
        stroke(b, [(1, 1), (4, 1)])
        key("n")
        until(lambda: b.eval("Party.pics.length") == 3 and score(b) == [0, 1], "N is Next without a point")
        # the board is as large as the window allows, and the whole page is in view
        r = b.eval("(() => { const r = document.querySelector('#acts').getBoundingClientRect(); return [r.bottom, innerHeight, document.querySelector('#pad').clientWidth]; })()")
        assert r[0] <= r[1] and r[2] > 400, r


# ---- P3: reveal, replay, alive, pictures to guess, the drawings of tonight ----
@test
def reveal_comes_into_focus_in_three_steps():
    with party() as (b, m):
        ready(b)
        options(b, reveal=True)
        until(lambda: idle(m), "idle")
        ink(b, 3)
        for y in (0, 1, 2, 3):
            stroke(b, [(0, y), (3, y)])
        stroke(b, [(8, 8), (8, 8)])
        b.pump(0.5)
        assert idle(m), "the panel shows nothing of the drawing before Reveal"
        assert text(b, "#reveal") == "Reveal"
        b.click("#reveal")
        blocks = lambda n: len({tuple(frame(m)[(y // n * n) * 16 + x // n * n] == frame(m)[y * 16 + x] for y in range(16) for x in range(16))}) == 1
        until(lambda: frame(m)[0] == GREEN and frame(m)[3 * 16 + 3] == GREEN and blocks(4) and frame(m)[9 * 16 + 9] != OFF,
              f"4x4 blocks: a full block keeps its colour, one LED spreads over its block: {frame(m)[0]}, {frame(m)[9 * 16 + 9]}")
        one = frame(m)[8 * 16 + 8]
        assert one[1] > 40 and one[0] == 0, f"a sixteenth of the light is still visible: {one}"
        assert text(b, "#reveal") == "Sharper"
        b.click("#reveal")
        until(lambda: blocks(2) and frame(m)[9 * 16 + 9] == frame(m)[8 * 16 + 8] != OFF and frame(m)[11 * 16 + 11] == OFF, "8x8 blocks")
        b.click("#reveal")
        until(lambda: lit(frame(m)) == [y * 16 + x for y in range(4) for x in range(4)] + [8 * 16 + 8], "the picture itself")
        assert not b.eval("!!document.querySelector('#reveal')"), "nothing left to reveal"
        # from here on strokes show at once
        stroke(b, [(12, 12), (14, 12)])
        until(lambda: len(lit(frame(m))) == 20, "a stroke after the reveal shows at once")
        b.click("#next")
        until(lambda: idle(m), "idle")
        # the steps also come by themselves
        stroke(b, [(0, 0), (3, 0)])
        b.click("#reveal")
        until(lambda: frame(m)[0] != OFF, "first step")
        t0 = time.time()
        until(lambda: lit(frame(m)) == [0, 1, 2, 3], "the steps follow by themselves", 14)
        assert time.time() - t0 > 6, "two steps of five seconds"


@test
def replay_and_alive_at_the_end_of_a_drawing():
    with party() as (b, m):
        ready(b)
        options(b, replay=True, alive=True)
        for y in (2, 5, 8, 11):
            stroke(b, [(2, y), (13, y)])
        until(lambda: len(lit(frame(m))) == 48, "drawn")
        b.click("#next")
        assert b.eval("Party.game.strokes.length") == 0, "the phone is free at once"
        seen = set()
        end = time.time() + 3.1
        while time.time() < end:
            seen.add(len(lit(layer(m) or [])))
        assert len([n for n in seen if 0 < n < 48]) >= 5 and 48 in seen, f"the strokes are played again: {sorted(seen)}"
        until(lambda: seg(m, 0)["fx"] != 0 and len(lit(layer(m))) == 48, f"then the drawing moves: an effect plays behind it: {seg(m, 0)}", 6)
        assert m.state()["info"]["leds"]["pwr"] < 850 * 0.94
        shot(b, "party-alive")
        until(lambda: idle(m), "and after a few seconds the panel is calm again", 10)
        # a new stroke ends the show at once
        stroke(b, [(2, 2), (13, 2)])
        b.click("#next")
        b.pump(0.5)
        stroke(b, [(7, 0), (7, 5)])
        until(lambda: lit(frame(m)) == [y * 16 + 7 for y in range(6)] and seg(m, 0)["fx"] == 0, f"the new drawing takes over: {lit(frame(m))}")
        b.pump(3)
        assert lit(frame(m)) == [y * 16 + 7 for y in range(6)], "and the overtaken show does not come back"


@test
def drawings_of_tonight_become_presets_and_a_playlist():
    with party() as (b, m):
        before = m.presets()
        ready(b)
        options(b, words="easy")
        names = []
        for k in range(3):
            names.append(word(b)[6:])
            stroke(b, [(1 + k, 1), (10, 10 + k)])
            b.click("#next")
        assert b.eval("Party.pics.length") == 3 and m.presets() == before and not writes(m), "nothing is stored while people play"
        b.click("#opt")
        assert text(b, "#o-pics") == "Drawings of tonight (3)"
        b.click("#o-pics")
        b.wait_for("document.querySelectorAll('#dlg .card').length == 3")
        wait_text(b, "Tap the drawings you want.")
        shot(b, "party-gallery")
        for k in (0, 2):
            b.eval(f"document.querySelectorAll('#dlg .card')[{k}].click()")
        wait_text(b, "2 chosen. On the panel they stay until somebody deletes them")
        b.eval("document.querySelector('#gsave').click()")
        wait_text(b, "Saved 2 drawings and a playlist of them", 40)
        until(lambda: m.state()["state"]["pl"] > 0, "the panel plays the playlist")
        s = m.state()
        new = {k: v for k, v in s["presets"].items() if k not in before}
        lists = [v for v in new.values() if "playlist" in v]
        pics = [v for v in new.values() if "playlist" not in v]
        assert len(lists) == 1 and len(pics) == 2 and lists[0]["n"] == "Tonight", new
        # newest first in the list: the third word, then the first
        assert [p["n"] for p in pics] == [names[2], names[0]], [p["n"] for p in pics]
        gifs = [n for n in s["files"] if n.startswith("party_")]
        assert len(gifs) == 2 and all(s["files"][n] <= 512 for n in gifs), f"small picture files that take no block: {s['files']}"
        im = Image.open(io.BytesIO(m.file(gifs[0])))
        assert im.size == (16, 16)
        # each preset: an effect behind the drawing, and a brightness that fits the power supply
        for p in pics:
            segs = [x for x in p["seg"] if x.get("stop")]
            assert len(segs) == 2 and segs[1]["n"] in gifs and segs[1]["bm"] == 16 and segs[0]["fx"] != 0, segs
            assert 0 < p["bri"] <= 128
        assert s["info"]["leds"]["pwr"] < 850 * 0.94
        # the party is over; a new stroke starts one again and remembers the playlist as what to go back to
        stroke(b, [(0, 0), (5, 0)])
        until(lambda: len(lit(frame(m))) == 6, "drawing again")
        b.click("#opt")
        b.click("#o-end")
        until(lambda: m.state()["state"]["pl"] > 0, "back to the playlist")
        # the end of the evening is when the drawings are looked at
        b.wait_for("document.querySelector('#dlg').open && document.querySelectorAll('#dlg .card').length == 3")
        assert "Drawings of tonight" in text(b, "#dlg h2")


@test
def a_drawing_can_be_taken_home_as_a_gif():
    with party() as (b, m):
        ready(b)
        stroke(b, [(1, 1), (12, 1)])
        ink(b, 4)
        stroke(b, [(1, 4), (12, 4)])
        b.click("#next")
        r = b.eval("(() => { const g = GIF.decode(Party.film(Party.pics[0]), 99), f = g.frames, last = f[f.length - 1].rgba, at = (x, y) => [...last.slice((y * 192 + x) * 4, (y * 192 + x) * 4 + 3)];"
                   " return [g.width, g.height, f.length, f[0].delay, f[f.length - 1].delay, at(18, 18), at(18, 54), at(100, 100)]; })()")
        assert r[:2] == [192, 192] and r[2] > 10 and r[3] < 200 and r[4] > 2000, r
        assert r[5] == [255, 0, 0] and r[6] == [0, 220, 255] and r[7] == [11, 12, 14], r
        b.click("#opt")
        b.click("#o-pics")
        b.eval("document.querySelector('#dlg .card').click()")
        b.eval("document.querySelector('#gdel').click()")
        wait_text(b, "No drawings yet")
        assert b.eval("Party.pics.length") == 0
        assert not writes(m)


@test
def photos_to_guess():
    with party() as (b, m):
        ready(b)
        b.click("#opt")
        b.set_files("#qfile", [os.path.join(ROOT, "tests", "images", n) for n in ("photo_duck.png", "icon_heart_black.png", "photo_ball_lowcontrast.png")])
        b.wait_for("!!Party.quiz && Party.quiz.list.length == 3", 30)
        assert text(b, "#word b") == "Picture 1 of 3"
        hard = b.eval("Party.quiz.list.map(q => q.hard)")
        assert hard == sorted(hard), f"the easiest first: {hard}"
        assert b.eval("Board.lit(Board.unhex(Party.game.base))") > 20, "the picture is on the phone"
        shot(b, "party-photo")
        b.pump(0.5)
        assert idle(m), "the panel shows nothing before Reveal"
        b.click("#reveal")
        until(lambda: len(lit(frame(m))) > 60 and seg(m, 0)["fx"] == 0, "first step on the panel")
        assert m.state()["info"]["leds"]["pwr"] < 850 * 0.94
        b.click("#reveal")
        b.click("#reveal")
        want = b.eval("Board.lit(Board.unhex(Party.game.base))")
        until(lambda: len(lit(frame(m))) == want, f"the picture itself: {len(lit(frame(m)))} of {want}")
        b.click("#next")
        assert text(b, "#word b") == "Picture 2 of 3"
        b.click("#next")
        b.click("#next")
        assert b.eval("Party.quiz") is None and b.eval("document.querySelector('#word').hidden"), "after the last picture the board is a board again"
        assert b.eval("Party.pics.length") == 0, "photos are not drawings of tonight"
        assert not writes(m), "nothing of a photo is stored on the device"


@test
def emoji_to_guess():
    with party() as (b, m):
        ready(b)
        b.click("#opt")
        b.click("#o-more summary")
        b.click("#o-emoji")
        b.pump(1.5)
        if b.eval("!Party.quiz"):
            wait_text(b, "no emoji pictures")
            print("      (this browser draws no emoji; only the message was checked)")
            return
        n = b.eval("Party.quiz.list.length")
        assert 1 <= n <= 8, n
        assert b.eval("Board.lit(Board.unhex(Party.game.base))") > 20
        shot(b, "party-emoji")
        assert not writes(m)


# ---- installing ----
def entry(url, script):
    sri = "sha384-" + base64.b64encode(hashlib.sha384(script).digest()).decode()
    return builder.entry_page(url, sri).encode()


@test
def the_entry_page_loads_the_script_and_checks_it():
    js = FILES["party.js"]
    assert len(FILES["entry"]) <= 512, f"the entry page is {len(FILES['entry'])} bytes"
    assert b"williamqwu.github.io/automatrix-wled/party-" in FILES["entry"] and b"integrity=\"sha384-" in FILES["entry"]
    # the same page, with the mock in the place of the hosted site
    name = "lib/party.js"
    with session(page=FILES["core"], path="/party.htm", size=(390, 800), mobile=True,
                 files=lambda m: {"party.htm": entry(m.url + "/" + name, js), name: js}) as (b, m):
        ready(b)
        stroke(b, [(2, 2), (6, 2)])
        until(lambda: len(lit(frame(m))) == 5, "the page from the entry file draws")
        assert m.files()["party.htm"] <= 512
    # a script that is not the one the entry page names is not run
    with session(page=FILES["core"], path="/party.htm", size=(390, 800), mobile=True, strict=False,
                 files=lambda m: {"party.htm": entry(m.url + "/" + name, js), name: js + b"\n;document.title='changed';"}) as (b, m):
        wait_text(b, "Party could not be loaded")
        assert b.eval("document.title") == "Party" and not b.eval("!!document.querySelector('#pad')")
        assert not m.log("/json/state"), "nothing was sent to the device"


@test
def the_hosted_page_draws_over_usb():
    with open(os.path.join(ROOT, "tests", "fake_serial.js"), encoding="utf-8") as f:
        fake = f.read()
    with session(page=FILES["site"], size=(1100, 800),
                 init=lambda m: f"window.__FAKE_SI = {json.dumps(m.http.get(m.url + '/json/si', timeout=5).json())};\n{fake}") as (b, m):
        wait_text(b, "Party: connect to your WLED device")
        wait_text(b, "A phone opens Party from the device itself")
        b.eval("[...document.querySelectorAll('button')].find(e => e.textContent == 'Connect over USB').click()")
        ready(b)
        px = lambda: b.eval("(() => { const p = __fake.port.px, o = []; for (let i = 0; i < 256; i++) if (p[i * 3] | p[i * 3 + 1] | p[i * 3 + 2]) o.push(i); return o; })()")
        stroke(b, [(2, 2), (6, 2)])
        until(lambda: px() == [34, 35, 36, 37, 38], f"the stroke went through the port: {px()}")
        cmds = b.eval("__fake.port.cmds.filter(o => o.seg).length")
        assert cmds >= 2
        assert not b.eval("!!document.querySelector('#gsave')")
        b.click("#next")
        until(lambda: px() == [], "Next clears the panel")
        # over USB nothing can be stored: the drawings of tonight can only be downloaded
        b.click("#opt")
        b.click("#o-pics")
        b.wait_for("document.querySelectorAll('#dlg .card').length == 1")
        assert not b.eval("!!document.querySelector('#gsave')") and b.eval("!!document.querySelector('#ggif')")

# ---- rule cards ----
@test
def rule_card_flashlight():
    with party() as (b, m):
        ready(b)
        options(b, rule="torch")
        assert text(b, "#card").startswith("Rule: Flashlight")
        stroke(b, [(1, 4), (14, 4)])
        # the window is where the finger was last: the end of the line
        until(lambda: lit(layer(m)) == row(4, range(10, 15)), f"only a window of the line is lit: {lit(layer(m))}")
        assert b.eval("Party.game.strokes[0].p.length") == 14, "the phone keeps the whole drawing"
        first = lit(layer(m))
        until(lambda: lit(layer(m)) != first, "left alone, the window wanders", 6)
        seen = set()
        for _ in range(40):
            px = lit(layer(m))
            assert len(px) <= 6 and all(i // 16 == 4 for i in px), px
            seen.add(tuple(px))
            time.sleep(0.05)
        assert len(seen) > 1
        shot(b, "party-rule-flashlight")
        b.click("#next")
        until(lambda: idle(m), "Next ends it")


@test
def rule_card_flash():
    with party() as (b, m):
        ready(b)
        options(b, rule="flash")
        stroke(b, [(2, 2), (6, 2)])
        b.pump(0.5)
        assert lit(layer(m)) == [] and text(b, "#reveal") == "Flash", "the panel stays dark"
        took = []
        for k in range(3):
            b.click("#reveal")
            until(lambda: len(lit(layer(m))) == 5, "the flash shows the drawing", 3)
            t0 = time.time()
            until(lambda: lit(layer(m)) == [], "and it is dark again", 4)
            took.append(time.time() - t0)
        assert took[2] > took[0] + 0.3, f"each flash lasts a little longer: {took}"
        b.eval("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'r' }))")
        until(lambda: len(lit(layer(m))) == 5, "R is the key for it", 3)


@test
def rule_card_vanishing_ink():
    with party() as (b, m):
        ready(b)
        options(b, rule="fade")
        stroke(b, [(2, 2), (6, 2)])
        until(lambda: len(lit(layer(m))) == 5, "drawn")
        t0 = time.time()
        until(lambda: lit(layer(m)) == [], "every dot goes out", 9)
        assert 3.5 < time.time() - t0 < 7, time.time() - t0
        assert b.eval("Party.game.strokes[0].p.length") == 5
        stroke(b, [(2, 2), (3, 2)])
        until(lambda: lit(layer(m)) == row(2, [2, 3]), "what is drawn again is lit again")


@test
def rule_card_ink():
    with party() as (b, m):
        ready(b)
        options(b, rule="ink")
        assert b.eval("!document.querySelector('#tank').hidden")
        ink(b, 8)
        for y in (1, 3, 5, 7):
            stroke(b, [(0, y), (15, y)])
        b.pump(0.3)
        n = len(lit(layer(m)))
        # eighty LEDs in one pure colour are 26 white ones
        assert 24 <= n <= 27, f"white runs out after {n} LEDs"
        assert b.eval("parseFloat(document.querySelector('#tank i').style.width)") < 4
        until(lambda: "ink is used up" in text(b, "#note"), "the page says why nothing more appears", 3)
        assert m.state()["state"]["bri"] == 70, "the ink limits the picture, so the brightness stays"
        # what is left of the ink is less than one white LED, which is at most two red ones
        ink(b, 0)
        stroke(b, [(0, 9), (15, 9)])
        b.pump(0.3)
        n2 = len(lit(layer(m)))
        assert n <= n2 <= n + 2, f"red after white ran out: {n2 - n} LEDs"
        ink(b, 9)
        stroke(b, [(0, 1), (15, 1)])
        until(lambda: len(lit(layer(m))) == n2 - 16, "erasing")
        ink(b, 0)
        stroke(b, [(0, 11), (15, 11)])
        until(lambda: len(lit(layer(m))) == n2, "gives ink back: sixteen red for sixteen white, and more would fit")
        assert b.eval("parseFloat(document.querySelector('#tank i').style.width)") > 30
        assert m.state()["info"]["leds"]["pwr"] < 850 * 0.94
        shot(b, "party-rule-ink")


@test
def rule_card_interference():
    with party() as (b, m):
        ready(b)
        options(b, rule="noise")
        stroke(b, [(2, 2), (6, 2)])
        until(lambda: seg(m, 0)["fx"] != 0 and len(lit(layer(m))) == 5 and not seg(m, 2), f"an effect plays behind the drawing: {seg(m, 0)}")
        light = seg(m, 0)["fx"]
        assert m.state()["info"]["leds"]["pwr"] < 850 * 0.94
        # changed in the middle of a drawing: the drawing goes on under the new card
        options(b, rule="storm")
        until(lambda: seg(m, 2) and seg(m, 2)["fx"] != 0 and seg(m, 2)["bm"] == 16 and seg(m, 0)["fx"] == 0, f"an effect plays over the drawing: {seg(m, 2)}")
        assert len(lit(layer(m))) == 5 and seg(m, 2)["bri"] > 0
        assert m.state()["info"]["leds"]["pwr"] < 850 * 0.94
        assert light != 0
        b.click("#next")
        until(lambda: not seg(m, 2) and idle(m), "Next takes the layer away")


@test
def rule_card_quicksand():
    with party() as (b, m):
        ready(b)
        options(b, rule="sand")
        stroke(b, [(3, 1), (8, 1)])
        until(lambda: lit(layer(m)) == row(1, range(3, 9)), "drawn")
        t0 = time.time()
        until(lambda: lit(layer(m)) != row(1, range(3, 9)), "the dots start to fall", 8)
        assert time.time() - t0 > 3, "not before four seconds are over"
        until(lambda: lit(layer(m)) == row(15, range(3, 9)), "and lie at the bottom", 8)
        ink(b, 3)
        stroke(b, [(3, 4), (5, 4)])
        until(lambda: len(lit(layer(m))) == 9, "a second stroke")
        b.click("#undo")
        until(lambda: lit(layer(m)) == row(1, range(3, 9)), "Undo stands the drawing up again, without the last stroke")
        assert b.eval("Party.pics.length") == 0
        b.click("#next")
        assert b.eval("Board.lit(Board.unhex(Party.pics[0].h))") == 6 and b.eval("Party.pics[0].h.slice((16 + 3) * 6, (16 + 3) * 6 + 6)") == "ff0000", "the drawing is kept as it was drawn"


@test
def rule_cards_are_dealt():
    with party() as (b, m):
        ready(b)
        assert b.eval("document.querySelector('#card').hidden")
        options(b, rule="any")
        seen = [text(b, "#card").split("\n")[0]]
        assert seen[0].startswith("Rule: ")
        for _ in range(3):
            b.click("#card")
            seen.append(text(b, "#card").split("\n")[0])
            assert seen[-1] != seen[-2], f"a tap gives another card: {seen}"
        stroke(b, [(2, 2), (6, 2)])
        b.click("#next")
        assert text(b, "#card").split("\n")[0] != seen[-1], "and so does every new drawing"
        options(b, rule="off")
        assert b.eval("document.querySelector('#card').hidden")
        stroke(b, [(2, 2), (6, 2)])
        until(lambda: len(lit(layer(m))) == 5, "a plain drawing again")


# ---- flipbook, light charades ----
@test
def a_flipbook_plays_its_pictures():
    with party() as (b, m):
        ready(b)
        options(b, flip=True, words="easy")
        assert b.eval("Words.L.move.includes(Party.game.word)"), text(b, "#word")
        assert b.eval("[...document.querySelectorAll('#film button')].map(e => e.textContent)") == ["1", "Add a picture"]
        stroke(b, [(2, 2), (6, 2)])
        until(lambda: len(lit(layer(m))) == 5, "the first picture")
        b.click("#page")
        ink(b, 3)
        stroke(b, [(2, 8), (6, 8)])
        assert b.eval("[...document.querySelectorAll('#film button')].map(e => e.textContent + (e.classList.contains('on') ? '*' : ''))") == ["1", "2*", "Add a picture"]
        one, two = row(2, range(2, 7)), row(2, range(2, 7)) + row(8, range(2, 7))
        seen, turns, last, end = set(), 0, None, time.time() + 4
        while time.time() < end:
            px = tuple(lit(layer(m)))
            if px in (tuple(one), tuple(two)):
                seen.add(px)
                turns += px != last
                last = px
            time.sleep(0.03)
        assert seen == {tuple(one), tuple(two)} and 5 <= turns <= 14, f"the panel shows both in turn, two or three a second: {turns}, {seen}"
        # back to the first picture: Undo works on the picture that is on the board
        b.eval("document.querySelector('#film button').click()")
        b.click("#undo")
        b.pump(1)
        assert b.eval("Party.game.frames.length") == 2 and b.eval("Party.game.frames[0].s.length") == 0
        stroke(b, [(2, 2), (6, 2)])
        # the page is loaded again in the middle: both pictures are still there
        b.open(m.url + "/party.htm")
        ready(b)
        assert b.eval("Party.game.frames.length") == 2 and b.eval("[...document.querySelectorAll('#film button')].length") == 3
        b.click("#next")
        assert b.eval("Party.pics[0].f.length") == 2 and b.eval("Party.game.frames.length") == 0
        until(lambda: idle(m), "Next ends it")
        r = b.eval("(() => { const g = GIF.decode(Party.film(Party.pics[0]), 99); return [g.width, g.frames.length, g.frames[0].delay]; })()")
        assert r == [192, 8, 380], r
        # saved to the panel it is one small animation
        before = m.presets()
        b.click("#opt")
        b.click("#o-pics")
        b.eval("document.querySelector('#dlg .card').click()")
        b.eval("document.querySelector('#gsave').click()")
        wait_text(b, "Saved the drawing as preset", 40)
        s = m.state()
        gifs = [n for n in s["files"] if n.startswith("party_")]
        im = Image.open(io.BytesIO(m.file(gifs[0])))
        assert len(gifs) == 1 and im.n_frames == 2 and im.size == (16, 16), (gifs, im.n_frames)
        new = [v for k, v in s["presets"].items() if k not in before]
        assert len(new) == 1 and len([x for x in new[0]["seg"] if x.get("stop")]) == 1, "the animation alone, no effect behind it"


@test
def light_charades():
    with party() as (b, m):
        ready(b)
        options(b, light=True, words="easy")
        assert word(b).startswith("Show: ") and b.eval("Words.L.light.includes(Party.game.word)"), text(b, "#word")
        assert b.eval("document.querySelector('#sq').hidden && document.querySelector('#ink').hidden && !document.querySelector('#undo')")
        cards = b.eval("[...document.querySelectorAll('.fxs button')].map(e => e.textContent)")
        assert len(cards) == 6 and len(set(cards)) == 6, cards
        assert b.eval("document.querySelector('#l-sx').disabled")
        shot(b, "party-light")
        # Which six are dealt is chance, and the mock draws every effect as one of four stand-in patterns: some
        # that are thin lines on a panel fill it there, and the current it reports then says nothing about the
        # brightness the page chose. The third card gets an effect that the mock draws about as bright as it is.
        b.eval("(() => { const f = Party.game.fx, id = Dev.effects.indexOf('Firenoise'), at = f.ids.indexOf(id);"
               " if (at >= 0) f.ids[at] = f.ids[2]; f.ids[2] = id; Party.ui(); })()")
        cards = b.eval("[...document.querySelectorAll('.fxs button')].map(e => e.textContent)")
        assert cards[2] == "Firenoise" and len(set(cards)) == 6, cards
        b.eval("document.querySelectorAll('.fxs button')[2].click()")
        fx = b.eval(f"Dev.effects.indexOf({json.dumps(cards[2])})")
        until(lambda: seg(m, 0)["fx"] == fx and not lit(layer(m)), f"the effect plays, and no picture: {seg(m, 0)}")
        assert fx > 0 and b.eval("document.querySelector('.fxs .on').textContent") == cards[2]
        # the brightness follows the effect in a message of its own
        dim = lambda: (m.state()["info"]["leds"]["pwr"], m.state()["state"]["bri"])
        until(lambda: dim()[0] < 850 * 0.94 and 0 < dim()[1] <= 70, f"dimmed to stay under the limit: {dim()}")
        for k, key, v in (("sx", "sx", 40), ("ix", "ix", 200)):
            b.eval(f"(() => {{ const e = document.querySelector('#l-{k}'); e.value = {v}; e.dispatchEvent(new Event('input', {{ bubbles: true }})); }})()")
            until(lambda: seg(m, 0)[key] == v, f"{k}: {seg(m, 0)}")
        b.eval("(() => { const e = document.querySelector('#l-pal'); e.value = 1; e.dispatchEvent(new Event('input', { bubbles: true })); })()")
        fire = b.eval("Dev.palettes.indexOf('Fire')")
        until(lambda: seg(m, 0)["pal"] == fire, f"the palette: {seg(m, 0)}")
        assert "Fire" in text(b, "#cards")
        # six other effects; a word that has an effect by its name gets it among the six
        b.click("#l-more")
        assert b.eval("[...document.querySelectorAll('.fxs button')].map(e => e.textContent)") != cards
        b.eval("Party.game.word = 'campfire'; Party.game.fx = null; Party.ui()")
        now = b.eval("[...document.querySelectorAll('.fxs button')].map(e => e.textContent)")
        assert "PS Fire" in now and "Firenoise" in now and len(set(now)) == 6, now
        # the timer does not paint over the effect
        options(b, timer=45)
        b.eval("document.querySelectorAll('.fxs button')[0].click()")
        b.eval("Party.game.t0 = Date.now() - 40000")
        b.pump(1.2)
        assert seg(m, 0)["fx"] != 0 and seg(m, 0)["col"][0] != [255, 0, 0] and b.eval("document.querySelector('#time').className") == "bad"
        b.click("#next")
        until(lambda: idle(m), "Next ends it")
        assert b.eval("!document.querySelector('.fxs .on')") and b.eval("Party.pics.length") == 0
        # back to drawing
        options(b, light=False)
        assert b.eval("!document.querySelector('#sq').hidden && document.querySelector('#cards').hidden")
        assert word(b).startswith("Draw: ") and b.eval("Words.L.easy.includes(Party.game.word)")
        stroke(b, [(2, 2), (6, 2)])
        until(lambda: len(lit(layer(m))) == 5 and seg(m, 0)["fx"] == 0, "a drawing again")
        assert not writes(m)


@test
def light_charades_when_the_device_cuts_an_answer_short():
    # without the effect details there would be no effect to offer
    def files(m):
        m.before = showing(m)
        m.set(fail_next={"path": "/json/fxdata", "cut": True, "times": 2})
        return {"party.htm.gz": FILES["party.htm.gz"]}
    with session(page=FILES["core"], path="/party.htm", files=files, size=(390, 800), mobile=True) as (b, m):
        ready(b)
        assert b.eval("Dev.fxdata.length") == b.eval("Dev.effects.length")
        options(b, light=True)
        assert len(b.eval("[...document.querySelectorAll('.fxs button')].map(e => e.textContent)")) == 6
        until(lambda: idle(m) and seg(m, 0)["fx"] == b.eval("Dev.effects.indexOf('Sindots')"), f"the calm effect is the one chosen with the details: {seg(m, 0)}")


# ---- several phones ----
def set_ups(m):
    """Requests that lay out the layers of the panel."""
    return [e for e in m.state()["log"] if e["path"].endswith("/json/state") and "startY" in json.dumps(e.get("body") or "")]


@test
def two_phones_draw_on_two_halves():
    with party() as (b, m):
        ready(b)
        phones(b, share="left")
        stroke(b, [(1, 2), (12, 2)])
        mine = row(2, range(1, 8))
        until(lambda: lit(layer(m)) == mine, f"a stroke is pulled into the left half: {lit(layer(m))}")
        assert seg(m, 0)["fx"] == 0, "nothing plays behind drawings on a shared panel"
        bri, n = m.state()["state"]["bri"], len(set_ups(m))
        shot(b, "party-left-half")
        with another_phone(m) as g:
            ready(g)
            g.wait_for("document.querySelector('#dlg').open && !!document.querySelector('#found')")
            g.pump(0.5)
            assert lit(layer(m)) == mine, "a phone that only opens the page touches nothing"
            phones(g, share="right")
            ink(g, 3)
            stroke(g, [(3, 5), (12, 5)])
            theirs = row(5, range(8, 13))
            until(lambda: lit(layer(m)) == mine + theirs, f"both drawings are on the panel: {lit(layer(m))}")
            assert layer(m)[theirs[0]] == GREEN and layer(m)[mine[0]] == RED
            assert len(set_ups(m)) == n and m.state()["state"]["bri"] == bri, "the second phone leaves layers and brightness alone"
            # each phone clears its own half
            b.click("#next")
            until(lambda: lit(layer(m)) == theirs, "Next on the first phone clears the left half")
            stroke(b, [(0, 9), (7, 9)])
            until(lambda: lit(layer(m)) == theirs + row(9, range(0, 8)), "and it draws on")
            g.click("#next")
            until(lambda: lit(layer(m)) == row(9, range(0, 8)), "Next on the second phone clears the right half")
            # leaving: the panel is not the second phone's to give back
            before = showing(m)
            g.eval("Party.end()")
            g.pump(0.6)
            assert showing(m) == before and lit(layer(m)) == row(9, range(0, 8))
        b.click("#opt")
        b.click("#o-end")
        until(lambda: showing(m) == m.before, "the first phone gives the panel back")
        assert not writes(m)


@test
def phones_draw_one_picture_together():
    with party() as (b, m):
        ready(b)
        options(b, words="medium")
        phones(b, share="all", code=482)
        stroke(b, [(1, 2), (6, 2)])
        mine = row(2, range(1, 7))
        until(lambda: lit(layer(m)) == mine, "the first phone draws")
        with another_phone(m) as g:
            ready(g)
            g.wait_for("document.querySelector('#dlg').open && !!document.querySelector('#found')")
            phones(g, share="all", code=482)
            options(g, words="medium")
            # the same passcode: the same words, in the same order
            assert word(g) == word(b) != "Tap to see your word" and "Word 1." in text(g, "#word"), (text(g, "#word"), text(b, "#word"))
            ink(g, 5)
            stroke(g, [(4, 6), (9, 6)])
            theirs = row(6, range(4, 10))
            until(lambda: lit(layer(m)) == mine + theirs, f"the second phone adds to the picture: {lit(layer(m))}")
            # the second phone moves on: the picture stays, because it is not the one that clears the panel
            g.click("#next")
            g.pump(0.5)
            assert lit(layer(m)) == mine + theirs
            b.click("#next")
            until(lambda: lit(layer(m)) == [], "Next on the phone that began clears the whole panel")
            assert word(g) == word(b) != "Tap to see your word" and "Word 2." in text(b, "#word"), (text(g, "#word"), text(b, "#word"))
            stroke(g, [(4, 6), (9, 6)])
            until(lambda: lit(layer(m)) == theirs, "and the second phone draws again")
            stroke(b, [(4, 6), (5, 6)])
            until(lambda: layer(m)[theirs[0]] == RED and layer(m)[theirs[2]] == BLUE, "on a shared panel the later stroke is on top")
            # another passcode, other words
            phones(g, code=483)
            assert word(g) and "Word 1." in text(g, "#word") and b.eval("Words.series('medium', [], 483)[0]") == g.eval("Party.game.word")
        assert not writes(m)


@test
def the_invitation_is_a_qr_code():
    with party() as (b, m):
        ready(b)
        b.click("#opt")
        b.click("#o-phones")
        b.wait_for("!!document.querySelector('#qr')")
        url = text(b, "#invite code")
        assert url == m.url + "/party.htm", url
        # the picture is the code for that address: every module, and a light margin around it
        r = b.eval("(() => { const c = document.querySelector('#qr'), g = c.getContext('2d'), q = QR.make(" + json.dumps(url) + "), k = c.width / (q.n + 8); let bad = 0;"
                   " for (let y = -4; y < q.n + 4; y++) for (let x = -4; x < q.n + 4; x++) { const d = g.getImageData((x + 4.5) * k, (y + 4.5) * k, 1, 1).data[0] < 128,"
                   " want = x >= 0 && y >= 0 && x < q.n && y < q.n && !!q.m[y * q.n + x]; bad += d != want; } return [q.n, k, bad, c.getBoundingClientRect().width]; })()")
        assert r[0] in (25, 29) and r[1] >= 4 and r[2] == 0 and r[3] >= 150, r
        assert "must be on the panel" not in text(b, "#dlg")
        shot(b, "party-phones")
        b.eval("document.querySelector('#newcode').click()")
        code = b.eval("Party.opt.code")
        assert 100 <= code <= 999 and b.eval("document.querySelector('#code').value") == str(code)
        # opened by the name of the device: the others get its number, which every phone can reach
        b.open(m.url.replace("127.0.0.1", "localhost") + "/party.htm")
        ready(b)
        assert b.eval("location.hostname") == "localhost"
        b.click("#opt")
        b.click("#o-phones")
        b.wait_for("!!document.querySelector('#qr')")
        assert text(b, "#invite code") == "http://" + m.state()["info"]["ip"] + "/party.htm", text(b, "#invite code")
        assert "must be on the panel" not in text(b, "#dlg")


@test
def an_invitation_says_where_the_phone_draws():
    """The link of the invitation carries the other half and the passcode, so that the phone that scans it
    has nothing to set."""
    with party() as (b, m):
        ready(b)
        options(b, words="medium")
        b.click("#opt")
        b.click("#o-phones")
        b.wait_for("!!document.querySelector('#qr')")
        change = lambda sel, v: b.eval(f"(() => {{ const e = document.querySelector('{sel}'); e.value = '{v}'; e.dispatchEvent(new Event('change', {{ bubbles: true }})); }})()")
        change("#o-share", "left")
        assert text(b, "#invite code") == m.url + "/party.htm?s=right", text(b, "#invite code")
        change("#code", 482)
        url = text(b, "#invite code")
        assert url == m.url + "/party.htm?s=right&c=482" and "The link tells them where they draw" in text(b, "#invite"), text(b, "#invite")
        assert b.eval("(() => { const q = QR.make(" + json.dumps(url) + "), c = document.querySelector('#qr'); return !!q && c.width == (q.n + 8) * 5; })()"), "the code is not the one of the link"
        b.eval("document.querySelector('#dlg button[value=ok]').click()")
        stroke(b, [(1, 2), (5, 2)])
        mine = row(2, range(1, 6))
        until(lambda: lit(layer(m)) == mine, "the first phone draws on the left")
        with another_phone(m) as g:
            g.open(url)
            ready(g)
            wait_text(g, "This phone draws on: The right half")
            g.pump(0.5)
            assert not g.eval("document.querySelector('#dlg').open"), "the phone still asks how to join"
            assert g.eval("[Party.opt.share, Party.opt.code].join()") == "right,482" and g.eval("location.search") == ""
            # the same passcode: the same word, once both have the same list
            options(g, words="medium")
            assert word(g) == word(b) != "Tap to see your word", (text(g, "#word"), text(b, "#word"))
            ink(g, 3)
            stroke(g, [(2, 6), (12, 6)])
            theirs = row(6, range(8, 13))
            until(lambda: lit(layer(m)) == mine + theirs, f"the second phone draws on the right: {lit(layer(m))}")
            # loaded again, the phone keeps its half and its place in the words
            g.click("#next")
            g.open(m.url + "/party.htm")
            ready(g)
            assert g.eval("[Party.opt.share, Party.opt.code, Party.game.n].join()") == "right,482,2"
        assert not writes(m)


# ---- layout ----
@test
def fits_a_phone():
    for w, h, dark in ((360, 640, False), (390, 844, True), (320, 568, False)):
        with party(size=(w, h), dark=dark) as (b, m):
            ready(b)
            options(b, words="medium", timer=60, score=True, reveal=True)
            stroke(b, [(1, 1), (9, 9)], 16)
            # the longest word there is: on a narrow phone it takes two lines, which the board gives up
            b.eval("Party.game.word = Object.values(Words.L).flat().sort((a, b) => b.length - a.length)[0]; Party.apply()")
            b.pump(0.2)
            assert len(word(b)) > 24, text(b, "#word")
            sw = b.eval("Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)")
            assert sw <= w, f"{w} px wide page is {sw} px wide"
            r = b.eval("(() => { const a = document.querySelector('#acts').getBoundingClientRect(), p = document.querySelector('#pad').getBoundingClientRect(); return [a.bottom, innerHeight, p.width, p.height]; })()")
            assert r[0] <= r[1] + 1, f"at {w}x{h} the buttons end at {r[0]}, below the screen"
            assert abs(r[2] - r[3]) < 1 and r[2] >= 250, f"the board at {w}x{h}: {r[2:]}"
            small = b.eval("[...document.querySelectorAll('#acts button, #opt')].filter(e => e.getBoundingClientRect().height < 36).map(e => e.id)")
            assert not small, f"buttons too small for a finger: {small}"
            # Every label inside its button, in the font of this machine and in a wide one. Fonts differ from phone
            # to phone, so the second look sets the letters apart until "Orange", the longest word in a row of five,
            # is as wide as in DejaVu Sans Bold (4.13 em): the widest of the common fonts, and what a Linux runner has.
            # Measured at the size of the labels: some fonts set small letters wider apart than large ones.
            spread = b.eval("(() => { const c = document.createElement('canvas').getContext('2d'); c.font = '700 14px ' + getComputedStyle(document.body).fontFamily;"
                            " return Math.max(0, (4.13 * 14 - c.measureText('Orange').width) / (6 * 14)); })()")
            # The header too: the title with its dot, both scores, the clock and Options on one line. On a second
            # line the dot would take its height from the board.
            for em in (0, spread):
                out, sw, head = b.eval("""(em => {
                    const all = [...document.querySelectorAll('#acts .btn')], wide = [...all, ...document.querySelectorAll('header > *')],
                        set = v => wide.forEach(e => { e.style.letterSpacing = v; });
                    set(em + 'em');
                    const out = all.filter(e => {
                        const r = document.createRange(), box = e.getBoundingClientRect();
                        r.selectNodeContents(e);
                        return [...r.getClientRects()].some(q => q.left < box.left - .5 || q.right > box.right + .5);
                    }).map(e => e.textContent), sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
                        dev = document.querySelector('#dev'), high = s => document.querySelector(s).getBoundingClientRect().height,
                        head = [dev.scrollWidth - dev.clientWidth, high('header') - high('#opt')];
                    set('');
                    return [out, sw, head];
                })(%s)""" % em)
                assert not out and sw <= w, f"at {w} px with the letters {em:.2f} em apart, labels stick out of their buttons: {out}; the page is {sw} px wide"
                assert head[0] <= 0 and head[1] < 1, (f"at {w} px with the letters {em:.2f} em apart, the title and its dot are {head[0]} px wider than "
                                                      f"their place and the header is {head[1]:.1f} px higher than its button")
            shot(b, f"party-{w}-{'dark' if dark else 'light'}")
            b.click("#opt")
            b.wait_for("document.querySelector('#dlg').open")
            d = b.eval("(() => { const r = document.querySelector('#dlg').getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom, innerHeight]; })()")
            assert d[0] >= 0 and d[1] <= w and d[2] >= 0 and d[3] <= d[4], f"Options on the screen at {w}x{h}: {d}"
            under = b.eval("""[...document.querySelectorAll('#dlg .chk')].filter(l => {
                const r = document.createRange(), box = l.querySelector('input').getBoundingClientRect();
                r.selectNodeContents(l);
                return [...r.getClientRects()].some(q => q.width > 30 && q.left < box.right);
            }).map(l => l.textContent.slice(0, 30))""")
            assert not under, f"at {w} px these labels wrap under their checkbox: {under}"
            if w == 390:
                shot(b, "party-options")


def main():
    global TMP
    sys.stdout.reconfigure(errors="backslashreplace")
    args = sys.argv[1:]
    if "-h" in args or "--help" in args:
        print(__doc__)
        return 0
    todo = [f for f in TESTS if not args or any(a in f.__name__ for a in args)]
    if not todo:
        sys.exit("no such test; there are: " + ", ".join(f.__name__ for f in TESTS))
    build()
    dist = os.path.join(ROOT, "dist")
    version = open(os.path.join(ROOT, "VERSION"), encoding="utf-8").read().strip()
    read = lambda *p: open(os.path.join(dist, *p), "rb").read()
    FILES.update({"party.htm.gz": read("party.htm.gz"), "party.js": read("site", f"party-{version}.js"), "entry": read("online", "party.htm")})
    assert gzip.decompress(FILES["party.htm.gz"]) == read("party.htm")
    failed, begin = [], time.time()
    with tempfile.TemporaryDirectory() as TMP:
        for key, src in (("core", "automatrix.htm"), ("site", os.path.join("site", "party.html"))):
            FILES[key] = os.path.join(TMP, key + ".htm")
            shutil.copy(os.path.join(dist, src), FILES[key])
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
