#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""Helpers for end-to-end tests: the built page in a headless browser, talking to the mock device.

    from e2e_lib import session, wait_text, drop_file
    with session() as (browser, mock):
        wait_text(browser, "Create")
        drop_file(browser, "#drop", "tests/images/cat.png")
        mock.set(offline_ms=2000)
        print(mock.files(), mock.presets())

When the body raises, the page's console output, its uncaught exceptions, the last requests and a
screenshot (tests/out/failure.png) are reported. A page that throws an uncaught exception or writes to
console.error also fails a test that would otherwise pass; pass strict=False to allow that.

    python tests/e2e_lib.py      self-test of these helpers against a tiny page
"""
import base64, contextlib, json, mimetypes, os, re, subprocess, sys, tempfile, threading, time

import requests

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "tests", "out")
sys.path.insert(0, os.path.join(ROOT, "tools"))
from jsrun import Browser, JsError  # noqa: E402


class Mock:
    """tools/mock_wled.py in a subprocess on a free port."""

    def __init__(self, page=None, fresh=False):
        cmd = [sys.executable, os.path.join(ROOT, "tools", "mock_wled.py"), "--port", "0"]
        if page:
            cmd += ["--page", os.path.abspath(page)]
        if fresh:
            cmd.append("--fresh")
        self.http = requests.Session()
        self.http.trust_env = False
        self.output = []
        self.proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8")
        first = self.proc.stdout.readline()
        m = re.search(r"http://127\.0\.0\.1:(\d+)", first)
        if not m:
            rest = self.proc.stdout.read()
            raise RuntimeError("the mock did not start:\n" + first + rest)
        self.port = int(m.group(1))
        self.url = m.group(0)
        threading.Thread(target=lambda: self.output.extend(self.proc.stdout), daemon=True).start()

    def _post(self, path, body):
        r = self.http.post(self.url + path, json=body, timeout=10)
        if not r.ok:
            raise ValueError(f"{path}: {r.text}")

    def state(self):
        return self.http.get(self.url + "/mock/state", timeout=10).json()

    def set(self, **kw):
        self._post("/mock/set", kw)

    def reset(self, **kw):
        self._post("/mock/reset", kw)

    def files(self):
        """{name: size}"""
        return self.state()["files"]

    def file(self, name):
        """The bytes of a stored file."""
        r = self.http.get(f"{self.url}/{requests.utils.quote(name)}", timeout=10)
        r.raise_for_status()
        return r.content

    def presets(self):
        return self.state()["presets"]

    def upload(self, name, data):
        """Store a file on the mock, as the page's own upload does."""
        r = self.http.post(self.url + "/upload", files={"data": ("/" + name, data)}, timeout=10)
        r.raise_for_status()

    def log(self, path=""):
        """Logged requests whose path contains `path`."""
        return [e for e in self.state()["log"] if path in e["path"]]

    def close(self):
        self.http.close()
        self.proc.terminate()
        self.proc.wait(timeout=10)


def build():
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "build.py"), "--no-budget"],
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode:
        raise RuntimeError("build failed:\n" + r.stdout + r.stderr)


def strict_check(browser):
    """Raise when the page threw an uncaught exception or wrote to console.error."""
    if browser.errors:
        raise AssertionError(f"{len(browser.errors)} uncaught exception(s) in the page: {browser.errors[0]}")
    bad = [text for level, text in browser.console if level in ("error", "assert")]
    if bad:
        raise AssertionError(f"{len(bad)} console error(s) in the page: {bad[0]}")


def report(browser, mock):
    """Print everything that helps to understand a failure."""
    sys.stdout.reconfigure(errors="backslashreplace")
    print("---- failure report ----")
    try:
        browser.pump(0.2)
        os.makedirs(OUT, exist_ok=True)
        shot(browser, "failure.png")
        print("screenshot: tests/out/failure.png")
    except Exception as e:
        print("no screenshot:", e)
    for level, text in browser.console[-40:]:
        print(f"console.{level}: {text}")
    for e in browser.errors:
        print("uncaught:", e)
    try:
        for e in mock.state()["log"][-15:]:
            print("request:", json.dumps(e, ensure_ascii=False)[:300])
    except Exception as e:
        print("the mock does not answer:", e)
    print("".join(mock.output[-30:]), end="")
    print("------------------------")


@contextlib.contextmanager
def session(page=None, fresh=False, build_page=True, query="", lang="en", size=(1280, 900), dark=False, mobile=False,
            strict=True, store=None, init=None, path="/automatrix.htm", files=None):
    """Build the page, start the mock, open the page. Yields (browser, mock).

    page: serve this file instead of the built page (nothing is built then).
    lang: language stored before the page loads, so that tests do not depend on the system; None = leave it.
    store: more values for the page's localStorage (without the "am." prefix); values that exist are kept.
    init: JavaScript that runs in every document before the page's own script; a function gets the mock.
    path: the address on the mock that is opened.
    files: {name: bytes} to store on the mock before the page opens; a function gets the mock and returns them.
    """
    if build_page and not page:
        build()
    mock = Mock(page, fresh)
    browser = None
    try:
        for name, data in ((files(mock) if callable(files) else files) or {}).items():
            mock.upload(name, data)
        browser = Browser(size=size, dark=dark, mobile=mobile)
        seed = {**({"lang": lang} if lang else {}), **(store or {})}
        if seed:
            pairs = [["am." + k, json.dumps(v)] for k, v in seed.items()]
            browser.cmd("Page.addScriptToEvaluateOnNewDocument", {"source":
                f"try {{ for (const [k, v] of {json.dumps(pairs)}) if (localStorage.getItem(k) == null) "
                "localStorage.setItem(k, v); } catch (e) {}"})
        if init:
            browser.cmd("Page.addScriptToEvaluateOnNewDocument", {"source": init(mock) if callable(init) else init})
        try:
            browser.open(mock.url + path + query)
            yield browser, mock
            browser.pump(0.1)
            if strict:
                strict_check(browser)
        except BaseException:
            report(browser, mock)
            raise
    finally:
        if browser:
            browser.close()
        mock.close()


# ---- acting on the page ----
def wait_text(browser, text, timeout=20):
    """Wait until the visible text of the page contains `text`."""
    try:
        browser.wait_for(f"document.body.innerText.includes({json.dumps(text)})", timeout)
    except JsError as e:
        seen = browser.eval("document.body.innerText.slice(0, 1500)")
        raise AssertionError(f"text not found: {text!r} ({e}). The page shows:\n{seen}") from None


def _transfer(paths):
    """JS that defines `dt`, a DataTransfer with the given files."""
    files = []
    for p in [paths] if isinstance(paths, (str, os.PathLike)) else paths:
        with open(p, "rb") as f:
            files.append([os.path.basename(p), mimetypes.guess_type(str(p))[0] or "",
                          base64.b64encode(f.read()).decode()])
    return (f"const dt = new DataTransfer(); for (const [n, type, b] of {json.dumps(files)}) "
            "dt.items.add(new File([Uint8Array.from(atob(b), c => c.charCodeAt(0))], n, {type}));")


def drop_file(browser, selector, path):
    """Drag one file (or a list of files) onto an element and drop it there."""
    ok = browser.eval(f"""(async () => {{
      const e = document.querySelector({json.dumps(selector)}); if (!e) return false;
      {_transfer(path)}
      const r = e.getBoundingClientRect();
      for (const type of ['dragenter', 'dragover', 'drop']) {{
        e.dispatchEvent(new DragEvent(type, {{ bubbles: true, cancelable: true, composed: true, dataTransfer: dt,
          clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }}));
        await new Promise(f => setTimeout(f, 20));
      }}
      return true;
    }})()""")
    if not ok:
        raise JsError(f"drop_file: no element for {selector}")
    browser.pump(0.05)


def paste_file(browser, path):
    """Paste one file (or a list of files), as Ctrl+V does with a picture on the clipboard."""
    browser.eval(f"""(() => {{
      {_transfer(path)}
      (document.activeElement || document.body).dispatchEvent(
        new ClipboardEvent('paste', {{ bubbles: true, cancelable: true, composed: true, clipboardData: dt }}));
    }})()""")
    browser.pump(0.05)


def shot(browser, name, full=False):
    """Save a screenshot to tests/out/ and return its path."""
    path = os.path.join(OUT, name if name.endswith(".png") else name + ".png")
    browser.screenshot(path, full=full)
    return path


# ---- self-test ----
SELF_PAGE = """<!doctype html><meta charset=utf-8><title>self-test</title><div id=z style="width:300px;height:200px;border:1px solid">Drop here</div><pre id=o></pre>
<script>
const say = s => { document.querySelector('#o').textContent += s + '\\n'; }, seen = [];
const take = async (how, dt) => { for (const f of dt.files) { const b = await createImageBitmap(f); say(`${how} ${f.name} ${f.type} ${f.size} ${b.width}x${b.height}`); } };
const z = document.querySelector('#z');
for (const t of ['dragenter', 'dragover', 'drop']) z.addEventListener(t, e => { e.preventDefault(); seen.push(t); if (t === 'drop') { say(seen.join('>')); take('drop', e.dataTransfer); } });
document.addEventListener('paste', e => take('paste', e.clipboardData));
fetch('/json/si').then(r => r.json()).then(j => say('device ' + j.info.name + ' lang ' + localStorage.getItem('am.lang')));
const ws = new WebSocket(`ws://${location.host}/ws`); ws.binaryType = 'arraybuffer'; let n = 0;
ws.onopen = () => ws.send('{"lv":true}');
ws.onmessage = e => { if (typeof e.data !== 'string' && ++n === 5) say('live ' + [...new Uint8Array(e.data).slice(0, 4)] + ' ' + e.data.byteLength); };
console.log('page ready');
</script>"""


def self_test():
    from PIL import Image
    fails = 0

    def check(name, good, note=""):
        nonlocal fails
        fails += not good
        print(("ok    " if good else "FAIL  ") + name + (f"  {note}" if note else ""))

    with tempfile.TemporaryDirectory() as tmp:
        page, pics = os.path.join(tmp, "page.htm"), [os.path.join(tmp, "a b.png"), os.path.join(tmp, "two.png")]
        with open(page, "w", encoding="utf-8") as f:
            f.write(SELF_PAGE)
        Image.new("RGB", (20, 10), (255, 0, 0)).save(pics[0])
        Image.new("RGB", (7, 9), (0, 255, 0)).save(pics[1])
        with session(page=page) as (b, m):
            wait_text(b, 'device Automatrix Test lang "en"')
            check("page served by the mock, language preset", True)
            wait_text(b, "live 76,2,16,16 772")
            check("live stream reaches the page", True)
            drop_file(b, "#z", pics)
            wait_text(b, "dragenter>dragover>drop")
            wait_text(b, f"drop a b.png image/png {os.path.getsize(pics[0])} 20x10")
            wait_text(b, "drop two.png image/png")
            check("drop_file delivers several real files", True)
            paste_file(b, pics[1])
            wait_text(b, f"paste two.png image/png {os.path.getsize(pics[1])} 7x9")
            check("paste_file", True)
            p = shot(b, "e2e-selftest")
            check("shot", os.path.getsize(p) > 1000, os.path.relpath(p, ROOT))
            check("mock.files / presets / log", "demo.gif" in m.files() and "1" in m.presets() and len(m.log("/json/si")) == 1)
            check("console captured", ("log", "page ready") in b.console)
            try:
                wait_text(b, "never there", timeout=0.3)
                check("wait_text fails with the page text", False)
            except AssertionError as e:
                check("wait_text fails with the page text", "Drop here" in str(e))
            m.set(offline_ms=300)
            time.sleep(0.5)
            check("mock is back after an outage", bool(m.state()["state"]["on"]))
        print("(the next report is expected)")
        try:
            with session(page=page) as (b, m):
                wait_text(b, "device")
                b.eval("setTimeout(() => { throw new Error('boom') }, 0); 1")
                b.pump(0.3)
            check("an uncaught page exception fails the session", False)
        except AssertionError as e:
            check("an uncaught page exception fails the session", "uncaught" in str(e))
    print("failed" if fails else "all passed")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(self_test())
