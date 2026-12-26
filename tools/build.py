#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""Build Automatrix for WLED into single-file pages.

    python tools/build.py                      # build both targets
    python tools/build.py --sizes              # also print the size of every source file
    python tools/build.py --deploy --host IP   # build, then upload the core page to a WLED device
    python tools/build.py --serve              # build, then serve the hosted page at http://localhost:8765/
                                               # (Web Serial needs https or localhost; works from any folder)

Targets
    core  dist/automatrix.htm(.gz)     the page that lives on the device; must fit the storage budget
          dist/automatrix-zh.js(.gz)   its Chinese dictionary, a second file on the device, loaded only
                                       when the language is Chinese; without it the page stays English
    site  dist/site/index.html         the hosted page (https or local file); also includes src/js/*.x.js
                                       and carries the dictionary inside

Source conventions the build relies on
    * src/js/*.js are concatenated in file-name order into one <script>; they share one global scope.
    * Comments are full-line only (`// ...`, or `/* ... */` blocks that start and end on their own lines).
      The build removes them, plus indentation, blank lines and the spaces between tokens that separate
      nothing. Line breaks, names, strings, templates and regular expressions are left as they are.
    * A regular expression may not directly follow `)`, `]` or `}`, and `${ }` in a template may not
      contain a string: the squeeze step reads `/` there as a division and stops on the other.
    * `__VERSION__` and `__TARGET__` are replaced with the version and the target name.
    * A dictionary is a statement of its own that starts a line with `I18N.add({` and ends with a line
      `});`. The core build moves these statements out of the page into the dictionary file.
"""
import argparse, functools, glob, gzip, http.server, os, re, sys, urllib.request, uuid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "src")
DIST = os.path.join(ROOT, "dist")
BLOCK = 4096
BUDGET_BLOCKS = 10                      # the core page may use at most this many 4 KB blocks on the device
DEVICE_FILE = "/automatrix.htm.gz"
LANG_FILE = "automatrix-zh.js"
_DICT = re.compile(r"^I18N\.add\(\{.*?\}\);$", re.M | re.S)


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def strip_js(text):
    out, in_block = [], False
    for line in text.splitlines():
        s = line.strip()
        if in_block:
            if s.endswith("*/"):
                in_block = False
            continue
        if not s or s.startswith("//"):
            continue
        if s.startswith("/*"):
            if not s.endswith("*/"):
                in_block = True
            continue
        out.append(s)
    return "\n".join(out)


_WORD = re.compile(r"[A-Za-z0-9_$\u0080-\uffff]+")
_BEFORE_REGEX = {"return", "typeof", "in", "of", "case", "do", "else", "void", "delete", "instanceof", "new", "throw",
                 "yield", "await"}


def js_tokens(src):
    """Split JavaScript into (kind, text): 's' space, 'n' space with a line break, 'w' word or number,
    'q' string, template or regular expression (kept as it is), 'p' one punctuation character (++ and -- are one)."""
    i, n, prev, out = 0, len(src), ("", ""), []
    while i < n:
        c, j = src[i], i + 1
        if c in " \t\r\n":
            while j < n and src[j] in " \t\r\n":
                j += 1
            kind = "n" if "\n" in src[i:j] else "s"
        elif src.startswith("//", i):
            j = src.find("\n", i)
            i = n if j < 0 else j
            continue
        elif src.startswith("/*", i):
            i = src.index("*/", i) + 2
            continue
        elif c in "'\"":
            while src[j] != c:
                j += 2 if src[j] == "\\" else 1
            j, kind = j + 1, "q"
        elif c == "`":
            # a template is one token, with everything inside ${ }
            depth = 0
            while depth or src[j] != "`":
                if src[j] == "\\":
                    j += 1
                elif src.startswith("${", j) and not depth:
                    depth, j = 1, j + 1
                elif depth and src[j] == "{":
                    depth += 1
                elif depth and src[j] == "}":
                    depth -= 1
                elif depth and src[j] in "'\"`":
                    raise SystemExit("build: a string inside ${ } of a template is not supported by the squeeze step")
                j += 1
            j, kind = j + 1, "q"
        elif c == "/" and (prev[0] == "" or (prev[0] == "w" and prev[1] in _BEFORE_REGEX)
                           or (prev[0] == "p" and prev[1] not in (")", "]", "}", "++", "--"))):
            cls = False
            while cls or src[j] != "/":
                if src[j] == "\\":
                    j += 1
                elif src[j] == "[":
                    cls = True
                elif src[j] == "]":
                    cls = False
                elif src[j] == "\n":
                    raise SystemExit("build: could not read a regular expression near: " + src[i:i + 60])
                j += 1
            j += 1
            while j < n and src[j].isalpha():
                j += 1
            kind = "q"
        elif _WORD.match(c):
            j, kind = _WORD.match(src, i).end(), "w"
        else:
            if src[i:i + 2] in ("++", "--"):
                j += 1
            kind = "p"
        tok = (kind, src[i:j])
        out.append(tok)
        if kind not in "sn":
            prev = tok
        i = j
    return out


def squeeze_js(src):
    """Remove the spaces that separate nothing. Line breaks stay, so statements end where they ended."""
    out, gap, prev = [], "", ""
    for kind, text in js_tokens(src):
        if kind in "sn":
            gap = "\n" if kind == "n" or gap == "\n" else " "
            continue
        if gap == "\n":
            out.append("\n")
        elif gap and prev:
            a, b = prev[-1], text[0]
            if (_WORD.match(a) and _WORD.match(b)) or (a in "+-/" and b in "+-/*") or (a.isdigit() and b == ".") \
                    or (a == "?" and b == "."):
                out.append(" ")
        out.append(text)
        gap, prev = "", text
    res = "".join(out)
    # the same tokens must come out again
    sig = lambda t: [x for x in js_tokens(t) if x[0] not in "sn"]
    if sig(res) != sig(src):
        sys.exit("build: the squeeze step changed the code")
    return res


def strip_css(text):
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"\s*([{};,])\s*", r"\1", text)
    text = re.sub(r";}", "}", text)
    return text.strip()


def js_files(target):
    files = sorted(glob.glob(os.path.join(SRC, "js", "*.js")), key=os.path.basename)
    if target == "core":
        files = [f for f in files if not f.endswith(".x.js")]
    return files


def gz(data):
    return gzip.compress(data, 9, mtime=0)


def build(target, sizes=False):
    version = read(os.path.join(ROOT, "VERSION")).strip()
    parts = [(os.path.basename(f), strip_js(read(f))) for f in js_files(target)]
    lang = b""
    if target == "core":
        # the dictionaries leave the page and become a file of their own
        lang = squeeze_js("\n".join(d for _, p in parts for d in _DICT.findall(p))).encode("utf-8")
        parts = [(n, _DICT.sub("", p)) for n, p in parts]
    parts = [(n, squeeze_js(p).strip()) for n, p in parts]
    js = "\n".join(p for _, p in parts if p)
    if "</script" in js.lower():
        sys.exit("build: JS must not contain '</script'")
    css = strip_css(read(os.path.join(SRC, "style.css")))
    html = read(os.path.join(SRC, "index.html"))
    if "/*CSS*/" not in html or "/*JS*/" not in html:
        sys.exit("build: src/index.html must contain the /*CSS*/ and /*JS*/ placeholders")
    html = html.replace("/*CSS*/", css).replace("/*JS*/", js)
    html = html.replace("__VERSION__", version).replace("__TARGET__", target)
    raw = html.encode("utf-8")
    if target == "core":
        out = os.path.join(DIST, "automatrix.htm")
    else:
        out = os.path.join(DIST, "site", "index.html")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "wb") as f:
        f.write(raw)
    packed = gz(raw)
    blocks = -(-len(packed) // BLOCK)
    print(f"{target}: {os.path.relpath(out, ROOT)}  {len(raw):,} B, gzip {len(packed):,} B = {blocks} blocks")
    if target == "core":
        with open(out + ".gz", "wb") as f:
            f.write(packed)
        lp = os.path.join(DIST, LANG_FILE)
        for path, data in ((lp, lang), (lp + ".gz", gz(lang))):
            with open(path, "wb") as f:
                f.write(data)
        print(f"      {os.path.relpath(lp, ROOT)}  {len(lang):,} B, gzip {len(gz(lang)):,} B = {-(-len(gz(lang)) // BLOCK)} blocks")
    if sizes:
        shell = read(os.path.join(SRC, "index.html")).encode("utf-8")
        rows = [("index.html", shell), ("style.css", css.encode("utf-8"))] + [(n, p.encode("utf-8")) for n, p in parts if p]
        for name, data in rows:
            print(f"    {name:24s} {len(data):7,} B   gzip alone {len(gz(data)):6,} B")
    return packed, blocks, gz(lang)


def deploy(host, packed, lang):
    ok = True
    for name, body, mark in ((DEVICE_FILE, packed, b"Automatrix"), ("/" + LANG_FILE + ".gz", lang, b"I18N.add")):
        boundary = uuid.uuid4().hex
        data = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"data\"; filename=\"{name}\"\r\n"
                f"Content-Type: application/gzip\r\n\r\n").encode() + body + f"\r\n--{boundary}--\r\n".encode()
        req = urllib.request.Request(f"http://{host}/upload", data=data, method="POST",
                                     headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
        with urllib.request.urlopen(req, timeout=40) as r:
            print(f"upload: {name}  HTTP {r.status} {r.read().decode('utf-8', 'replace').strip()}")
        # the device serves the file under its name without .gz
        with urllib.request.urlopen(f"http://{host}{name[:-3]}", timeout=20) as r:
            data = r.read()
            if data[:2] == b"\x1f\x8b":
                data = gzip.decompress(data)
        good = data == gzip.decompress(body) and mark in data
        ok = ok and good
        print(f"verify: http://{host}{name[:-3]}  {'OK' if good else 'FAILED'} ({len(data):,} B)")
    return ok


class SitePage(http.server.SimpleHTTPRequestHandler):
    """Serves dist/site; any address that is not a file gets the page itself."""

    def translate_path(self, path):
        p = super().translate_path(path)
        return p if os.path.isfile(p) else os.path.join(self.directory, "index.html")

    def log_message(self, *a):
        pass


def serve(port, host):
    site = os.path.join(DIST, "site")
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(SitePage, directory=site))
    url = f"http://localhost:{srv.server_address[1]}/"
    print(f"serving the hosted page at {url + ('?host=' + host if host else '')}   (Ctrl+C stops it)")
    print("open it in Chrome or Edge; 'Connect over USB' is on the first screen when no address is given", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sizes", action="store_true", help="print the size of every source file")
    ap.add_argument("--no-budget", action="store_true", help="do not fail when the core page is over budget")
    ap.add_argument("--deploy", action="store_true", help="upload the core page to the device")
    ap.add_argument("--host", default=os.environ.get("AUTOMATRIX_HOST"), help="device address (or set AUTOMATRIX_HOST)")
    ap.add_argument("--serve", nargs="?", type=int, const=8765, metavar="PORT",
                    help="serve the hosted page on this computer (default port 8765)")
    a = ap.parse_args()
    if not os.path.exists(os.path.join(SRC, "index.html")) or not os.path.exists(os.path.join(SRC, "style.css")):
        # The page shell does not exist yet: only report module sizes.
        for f in js_files("site"):
            data = squeeze_js(strip_js(read(f))).encode("utf-8")
            print(f"    {os.path.basename(f):24s} {len(data):7,} B   gzip alone {len(gz(data)):6,} B")
        sys.exit("build: src/index.html or src/style.css is missing; printed module sizes only")
    packed, blocks, lang = build("core", a.sizes)
    build("site", False)
    over = blocks > BUDGET_BLOCKS
    if over:
        print(f"build: core page is {blocks} blocks, budget is {BUDGET_BLOCKS} ({BUDGET_BLOCKS * BLOCK:,} B gzip)")
        if not a.no_budget:
            sys.exit(2)
    if a.deploy:
        if not a.host:
            sys.exit("build: --deploy needs --host <device address> (or AUTOMATRIX_HOST)")
        if over:
            sys.exit("build: not deploying an over-budget page")
        if not deploy(a.host, packed, lang):
            sys.exit(1)
    if a.serve is not None:
        serve(a.serve, a.host if not a.deploy else None)


if __name__ == "__main__":
    main()
