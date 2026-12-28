#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""Run JavaScript in a headless Chrome or Edge through the DevTools protocol.

There is no Node.js in this project. Unit tests, screenshots and end-to-end checks all run in a real
browser that is driven from Python. Needs the `requests` and `websocket-client` packages.

    python tools/jsrun.py unit                       # run every tests/unit/*.test.js
    python tools/jsrun.py unit reduce                # only files whose name contains "reduce"
    python tools/jsrun.py shot URL out.png           # screenshot (options: --size 1280x900 --dark --full
                                                     #   --mobile --wait 500 --eval "js to run first")
    python tools/jsrun.py eval URL "expression"      # print the JSON value of an expression

Unit test files
    A test file is plain JS. The first lines may say which sources to load, in order:
        // @load 00-util.js 10-gif.js party/js/60-board.js
    A name is a file in src/js; one with a slash is a path below src. Without that line every src/js
    file whose name starts below 50 is loaded (no UI, no main).
    Available in tests:
        test(name, fn)            fn may be async
        ok(cond, msg)  eq(a, b, msg)  near(a, b, eps, msg)
        await img('name.png')     -> {w, h, d: Uint8ClampedArray RGBA} from tests/images/
        await blob('name.gif')    -> Blob of a file in tests/images/
        emit('file.png', dataUrlOrText)   saved to tests/out/ so that it can be looked at
        log(...)                  printed by the runner

Use from Python
    from jsrun import Browser
    b = Browser(); b.open(url); b.eval("1+1"); b.screenshot("x.png"); b.close()

What a page downloads while it is driven from here (a backup, a picture) is written to tests/out/downloads,
or to the folder that AUTOMATRIX_DOWNLOADS names, and not to the Downloads folder of the user.
"""
import base64, glob, json, mimetypes, os, re, shutil, subprocess, sys, tempfile, time

import requests
import websocket

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOWNLOADS = os.path.abspath(os.environ.get("AUTOMATRIX_DOWNLOADS") or os.path.join(ROOT, "tests", "out", "downloads"))
CANDIDATES = [
    os.environ.get("AUTOMATRIX_BROWSER") or "",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge",
]


def find_browser():
    for c in CANDIDATES:
        if c and os.path.exists(c):
            return c
    sys.exit("jsrun: no Chrome or Edge found; set AUTOMATRIX_BROWSER to the executable")


class JsError(Exception):
    pass


class Browser:
    def __init__(self, size=(1280, 900), dark=False, mobile=False):
        self.dir = tempfile.mkdtemp(prefix="amx-cdp-")
        self.proc = subprocess.Popen(
            [find_browser(), "--headless=new", "--remote-debugging-port=0", f"--user-data-dir={self.dir}",
             "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--remote-allow-origins=*",
             "--disable-extensions", "--mute-audio", f"--window-size={size[0]},{size[1]}", "about:blank"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        port_file = os.path.join(self.dir, "DevToolsActivePort")
        t0 = time.time()
        while not os.path.exists(port_file) or not open(port_file).read().strip():
            if time.time() - t0 > 30:
                raise RuntimeError("browser did not start")
            time.sleep(0.1)
        self.port = int(open(port_file).read().split()[0])
        page = None
        while page is None:
            tabs = requests.get(f"http://127.0.0.1:{self.port}/json", timeout=5).json()
            page = next((t for t in tabs if t.get("type") == "page"), None)
            if page is None:
                time.sleep(0.1)
        self.ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=60, suppress_origin=True)
        self.n = 0
        self.console = []      # [(level, text)]
        self.errors = []       # uncaught exceptions
        self.events = []
        for m in ("Page.enable", "Runtime.enable", "DOM.enable"):
            self.cmd(m)
        # What a page downloads (a backup, a picture) goes to a folder of the tests, never to the
        # Downloads folder of whoever runs them.
        os.makedirs(DOWNLOADS, exist_ok=True)
        self.cmd("Browser.setDownloadBehavior", {"behavior": "allow", "downloadPath": DOWNLOADS})
        self.view(size[0], size[1], mobile)
        # Always set, so that the result does not depend on the appearance of the computer the tests run on.
        self.dark(dark)

    # ---- protocol ----
    def _event(self, msg):
        m, p = msg.get("method"), msg.get("params", {})
        if m == "Runtime.consoleAPICalled":
            text = " ".join(str(a.get("value", a.get("description", ""))) for a in p.get("args", []))
            self.console.append((p.get("type"), text))
        elif m == "Runtime.exceptionThrown":
            d = p.get("exceptionDetails", {})
            self.errors.append((d.get("exception", {}) or {}).get("description") or d.get("text", "?"))
        else:
            self.events.append(m)

    def cmd(self, method, params=None, timeout=60):
        self.n += 1
        mid = self.n
        self.ws.send(json.dumps({"id": mid, "method": method, "params": params or {}}))
        self.ws.settimeout(timeout)
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == mid:
                if "error" in msg:
                    raise JsError(f"{method}: {msg['error']}")
                return msg.get("result", {})
            self._event(msg)

    def pump(self, seconds):
        """Read pending events for a while (console output, exceptions)."""
        end = time.time() + seconds
        while time.time() < end:
            self.ws.settimeout(max(0.05, end - time.time()))
            try:
                self._event(json.loads(self.ws.recv()))
            except websocket.WebSocketTimeoutException:
                break

    # ---- page control ----
    def view(self, w, h, mobile=False):
        self.cmd("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 1, "mobile": mobile})

    def dark(self, on=True):
        self.cmd("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-color-scheme", "value": "dark" if on else "light"}]})

    def open(self, url, wait=0.2):
        self.events.clear()
        self.cmd("Page.navigate", {"url": url})
        t0 = time.time()
        while "Page.loadEventFired" not in self.events and time.time() - t0 < 30:
            self.pump(0.1)
        self.pump(wait)

    def eval(self, expr, timeout=120):
        r = self.cmd("Runtime.evaluate", {"expression": expr, "awaitPromise": True, "returnByValue": True,
                                          "userGesture": True}, timeout=timeout)
        if "exceptionDetails" in r:
            d = r["exceptionDetails"]
            raise JsError((d.get("exception", {}) or {}).get("description") or d.get("text", "?"))
        return r.get("result", {}).get("value")

    def wait_for(self, expr, timeout=20, step=0.1):
        """Wait until a JS expression is truthy; returns its value."""
        t0 = time.time()
        while True:
            v = self.eval(expr)
            if v:
                return v
            if time.time() - t0 > timeout:
                raise JsError(f"timeout waiting for: {expr}")
            time.sleep(step)

    def click(self, selector):
        box = self.eval(f"(()=>{{const e=document.querySelector({json.dumps(selector)});if(!e)return null;"
                        "e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();"
                        "return [r.left+r.width/2,r.top+r.height/2]})()")
        if not box:
            raise JsError(f"click: no element for {selector}")
        for kind in ("mousePressed", "mouseReleased"):
            self.cmd("Input.dispatchMouseEvent", {"type": kind, "x": box[0], "y": box[1], "button": "left", "clickCount": 1})
        self.pump(0.05)

    def set_files(self, selector, paths):
        """Choose files in an <input type=file>, like a person using the file dialog."""
        doc = self.cmd("DOM.getDocument")["root"]["nodeId"]
        node = self.cmd("DOM.querySelector", {"nodeId": doc, "selector": selector})["nodeId"]
        if not node:
            raise JsError(f"set_files: no element for {selector}")
        self.cmd("DOM.setFileInputFiles", {"nodeId": node, "files": [os.path.abspath(p) for p in paths]})
        self.pump(0.05)

    def screenshot(self, path, full=False):
        params = {"format": "png"}
        if full:
            m = self.cmd("Page.getLayoutMetrics")["cssContentSize"]
            params.update(captureBeyondViewport=True, clip={"x": 0, "y": 0, "width": m["width"], "height": m["height"], "scale": 1})
        data = self.cmd("Page.captureScreenshot", params)["data"]
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        with open(path, "wb") as f:
            f.write(base64.b64decode(data))

    def close(self):
        try:
            self.cmd("Browser.close", timeout=5)
        except Exception:
            pass
        try:
            self.ws.close()
        except Exception:
            pass
        try:
            self.proc.wait(timeout=5)
        except Exception:
            self.proc.kill()
        shutil.rmtree(self.dir, ignore_errors=True)


# ---- unit tests ----
PRELUDE = r"""
const __T = [], __OUT = {}, __LOG = [];
function test(name, fn) { __T.push([name, fn]); }
function ok(c, m) { if (!c) throw new Error(m || 'assertion failed'); }
function eq(a, b, m) { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error((m ? m + ': ' : '') + 'expected ' + y + ', got ' + x); }
function near(a, b, eps, m) { if (!(Math.abs(a - b) <= (eps == null ? 1e-6 : eps))) throw new Error((m ? m + ': ' : '') + 'expected ' + b + ' +-' + eps + ', got ' + a); }
function log(...a) { __LOG.push(a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')); }
function emit(name, data) { __OUT[name] = data; }
async function blob(name) { if (!__FILES[name]) throw new Error('no test file ' + name); return (await fetch(__FILES[name])).blob(); }
async function img(name) {
  const bmp = await createImageBitmap(await blob(name));
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
  return { w: bmp.width, h: bmp.height, d: x.getImageData(0, 0, bmp.width, bmp.height).data };
}
async function __run() {
  const res = [];
  for (const [name, fn] of __T) {
    const t0 = performance.now();
    try { await fn(); res.push({ name, ok: true, ms: Math.round(performance.now() - t0) }); }
    catch (e) { res.push({ name, ok: false, err: String(e && e.stack || e) }); }
  }
  return { res, out: __OUT, log: __LOG };
}
"""


def data_url(path):
    mime = mimetypes.guess_type(path)[0] or "application/octet-stream"
    with open(path, "rb") as f:
        return f"data:{mime};base64," + base64.b64encode(f.read()).decode()


def unit_page(test_path):
    src = open(test_path, encoding="utf-8").read()
    m = re.search(r"^//\s*@load\s+(.+)$", src, re.M)
    if m:
        names = m.group(1).split()
    else:
        names = [os.path.basename(f) for f in sorted(glob.glob(os.path.join(ROOT, "src", "js", "*.js")))
                 if os.path.basename(f)[:2].isdigit() and int(os.path.basename(f)[:2]) < 50]
    mods = "\n".join(open(os.path.join(ROOT, "src", *(n.split("/") if "/" in n else ("js", n))), encoding="utf-8").read()
                     for n in names)
    files = {}
    if re.search(r"\b(img|blob)\(", src):
        for f in sorted(glob.glob(os.path.join(ROOT, "tests", "images", "*"))):
            if os.path.isfile(f):
                files[os.path.basename(f)] = data_url(f)
    esc = lambda s: s.replace("</script", "<\\/script")
    return ("<!doctype html><meta charset=utf-8><title>unit</title><body><div id=toasts></div><dialog id=dlg></dialog>"
            f"<script>const __FILES = {json.dumps(files)};{PRELUDE}</script>\n<script>\n{esc(mods)}\n</script>\n<script>\n{esc(src)}\n</script>")


def run_unit(pattern=None):
    tests = sorted(glob.glob(os.path.join(ROOT, "tests", "unit", "*.test.js")))
    if pattern:
        tests = [t for t in tests if pattern in os.path.basename(t)]
    if not tests:
        print("no test files")
        return 1
    out_dir = os.path.join(ROOT, "tests", "out")
    os.makedirs(out_dir, exist_ok=True)
    b = Browser()
    failed = total = 0
    try:
        for path in tests:
            page = os.path.join(b.dir, "unit.html")
            with open(page, "w", encoding="utf-8") as f:
                f.write(unit_page(path))
            b.console.clear(); b.errors.clear()
            b.open("file:///" + page.replace("\\", "/"))
            print(os.path.basename(path))
            for e in b.errors:
                print("  LOAD ERROR", e)
                failed += 1
            r = b.eval("__run()", timeout=600)
            for line in r["log"]:
                print("  |", line)
            for t in r["res"]:
                total += 1
                if t["ok"]:
                    print(f"  ok    {t['name']}  ({t['ms']} ms)")
                else:
                    failed += 1
                    print(f"  FAIL  {t['name']}\n        " + t["err"].replace("\n", "\n        "))
            for name, data in r["out"].items():
                dest = os.path.join(out_dir, os.path.basename(name))
                if isinstance(data, str) and data.startswith("data:"):
                    with open(dest, "wb") as f:
                        f.write(base64.b64decode(data.split(",", 1)[1]))
                else:
                    with open(dest, "w", encoding="utf-8") as f:
                        f.write(data if isinstance(data, str) else json.dumps(data))
                print(f"  wrote tests/out/{os.path.basename(name)}")
    finally:
        b.close()
    print(f"{total - failed if failed <= total else 0}/{total} passed" + (f", {failed} FAILED" if failed else ""))
    return 1 if failed else 0


def main():
    a = sys.argv[1:]
    if not a or a[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    if a[0] == "unit":
        return run_unit(a[1] if len(a) > 1 else None)
    if a[0] in ("shot", "eval"):
        opts = {"size": "1280x900", "wait": "400", "eval": None}
        flags = set()
        pos = []
        i = 1
        while i < len(a):
            if a[i] in ("--dark", "--full", "--mobile"):
                flags.add(a[i][2:])
            elif a[i].startswith("--") and a[i][2:] in opts:
                opts[a[i][2:]] = a[i + 1]; i += 1
            else:
                pos.append(a[i])
            i += 1
        w, h = (int(x) for x in opts["size"].split("x"))
        b = Browser(size=(w, h), dark="dark" in flags, mobile="mobile" in flags)
        try:
            url = pos[0]
            if os.path.exists(url):
                url = "file:///" + os.path.abspath(url).replace("\\", "/")
            b.open(url, wait=int(opts["wait"]) / 1000)
            if a[0] == "eval":
                print(json.dumps(b.eval(pos[1]), ensure_ascii=False, indent=1))
            else:
                if opts["eval"]:
                    b.eval(opts["eval"]); b.pump(int(opts["wait"]) / 1000)
                b.screenshot(pos[1], full="full" in flags)
                print("wrote", pos[1])
            for e in b.errors:
                print("PAGE ERROR", e)
        finally:
            b.close()
        return 0
    print(__doc__)
    return 1


if __name__ == "__main__":
    sys.exit(main())
