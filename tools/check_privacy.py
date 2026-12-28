#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""Look for private data and stray non-English text in everything that would be published.

    python tools/check_privacy.py                # scan the tree
    python tools/check_privacy.py --deny word    # also reject a word (repeatable)
    python tools/check_privacy.py --self-test    # check the scanner itself

Scanned: the files git would publish (tracked, plus untracked and not ignored) and the built pages
dist/automatrix.htm, dist/automatrix-zh.js and dist/site/index.html when they exist. File names are scanned too (line 0).

Rules
    ip      private and link-local IPv4 addresses; loopback and the documentation ranges are fine
    mac     hardware addresses: colon, dash, dotted or bare notation
    host    .local names and wled-... device names
    home    home-directory paths that contain a user name
    email   e-mail addresses other than noreply addresses
    cjk     Chinese, Japanese or Korean characters, except string arguments of I18N.add( in src/js/*.js,
            in src/party/js/*.js and in the built pages and scripts
    deny    words from --deny and from the untracked file .privacy-deny (one per line, # starts a comment);
            case is ignored and only whole words match, so a short name does not hit longer words
Binary files are skipped. Images are listed for review by eye: look for private content and metadata.

Exit code: 0 clean, 1 findings, 2 the scan could not run.
"""
import argparse, fnmatch, ipaddress, os, re, subprocess, sys

from check_i18n import dictionary_ranges, tokens

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DENY_FILE = ".privacy-deny"
with open(os.path.join(ROOT, "VERSION"), encoding="utf-8") as _f:
    BUILT = ["dist/automatrix.htm", "dist/automatrix-zh.js", "dist/site/index.html", "dist/party.htm", "dist/site/party.html",
             f"dist/site/party-{_f.read().strip()}.js", "dist/online/party.htm"]
IMAGES = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".avif", ".heic", ".tif", ".tiff")

# Written as tuples so that this file does not trip its own rule.
PRIVATE = [ipaddress.ip_network((bytes(octets), bits)) for octets, bits in (
    ((10, 0, 0, 0), 8), ((172, 16, 0, 0), 12), ((192, 168, 0, 0), 16), ((169, 254, 0, 0), 16))]
MAC_OK = {"aabbccddeeff", "000000000000"}

IP = re.compile(r"(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?!\d|\.\d)")
MAC = re.compile(r"(?<![0-9A-Za-z])(?:[0-9a-f]{2}([:-])[0-9a-f]{2}(?:\1[0-9a-f]{2}){4}"
                 r"|[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}|[0-9a-f]{12})(?![0-9A-Za-z])", re.I)
UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", re.I)
LOCAL = re.compile(r"(?<![\w-])[a-z0-9][a-z0-9-]*\.local(?![\w-])", re.I)
WLED = re.compile(r"(?<![\w-])wled-[a-z0-9][a-z0-9-]*", re.I)
HOME = re.compile(r"(?:(?<![a-z])[a-z]:[\\/]+Users|(?<![\w.])/(?:[a-z]/)?Users|(?<![\w.])/home)[\\/]+(\w[\w.-]*)", re.I)
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.([a-z]{2,})(?![\w-])", re.I)
CJK = re.compile("[\u1100-\u11ff\u2e80-\u2fdf\u3000-\u30ff\u3100-\u31ff\u3400-\u4dbf\u4e00-\u9fff"
                 "\uac00-\ud7af\uf900-\ufaff\uff00-\uffef\U00020000-\U0003ffff]+")


def deny_pattern(word):
    # Whole words only. A side that is not an ASCII letter or digit needs no boundary.
    edge = "[A-Za-z0-9]"
    left = f"(?<!{edge})" if re.match(edge, word) else ""
    right = f"(?!{edge})" if re.match(edge, word[-1]) else ""
    return re.compile(left + re.escape(word) + right, re.I)


def scan_line(line, deny):
    """Yield (rule, text) for everything except CJK."""
    for m in IP.finditer(line):
        try:
            ip = ipaddress.ip_address(m[0])
        except ValueError:
            continue
        if any(ip in net for net in PRIVATE):
            yield "ip", m[0]
    uuids = [m.span() for m in UUID.finditer(line)]
    for m in MAC.finditer(line):
        digits = re.sub(r"[^0-9a-f]", "", m[0].lower())
        if digits in MAC_OK or any(a <= m.start() and m.end() <= b for a, b in uuids):
            continue
        # Twelve bare characters count only when they mix letters and digits; otherwise it is a number or a word.
        if len(m[0]) == 12 and (digits.isdigit() or digits.isalpha()):
            continue
        yield "mac", m[0]
    for m in LOCAL.finditer(line):
        yield "host", m[0]
    for m in WLED.finditer(line):
        # "WLED-compatible" is prose; a device name is lower case or carries a digit.
        if m[0].startswith("WLED-") and not re.search(r"\d", m[0]):
            continue
        yield "host", m[0]
    for m in HOME.finditer(line):
        if m[1].lower() != "public":
            yield "home", m[0]
    for m in EMAIL.finditer(line):
        if "noreply" not in m[0].lower() and "." + m[1].lower() not in IMAGES:
            yield "email", m[0]
    for word, pattern in deny:
        if pattern.search(line):
            yield "deny", word


def dictionary_spans(js, base=0):
    """Offsets of the string literals inside I18N.add( calls."""
    toks = [t for t in tokens(js) if t.kind != "com"]
    for a, b in dictionary_ranges(toks):
        for t in toks[a:b + 1]:
            if t.kind in ("str", "tpl"):
                yield base + t.pos, base + t.end


def scan_text(name, text, deny):
    """Returns [(line number, rule, text)]. name: path relative to the project, with forward slashes."""
    found = [(0, rule, what) for rule, what in scan_line(name, deny)]
    found += [(0, "cjk", m[0]) for m in CJK.finditer(name)]
    for no, line in enumerate(text.split("\n"), 1):
        found += [(no, rule, what) for rule, what in scan_line(line, deny)]
    hits = list(CJK.finditer(text))
    if hits:
        allowed = []
        if fnmatch.fnmatch(name, "src/js/*.js") or fnmatch.fnmatch(name, "src/party/js/*.js"):
            allowed = list(dictionary_spans(text))
        elif name in BUILT and name.endswith(".js"):
            allowed = list(dictionary_spans(text))
        elif name in BUILT:
            for m in re.finditer(r"<script[^>]*>(.*?)</script", text, re.S | re.I):
                allowed += dictionary_spans(m[1], m.start(1))
        by_line = {}
        for m in hits:
            if not any(a <= m.start() and m.end() <= b for a, b in allowed):
                by_line.setdefault(text.count("\n", 0, m.start()) + 1, []).append(m[0])
        found += [(no, "cjk", " ".join(parts)) for no, parts in by_line.items()]
    return sorted(found, key=lambda f: f[0])


def published():
    r = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
                       cwd=ROOT, capture_output=True)
    if r.returncode:
        raise RuntimeError(r.stderr.decode("utf-8", "replace").strip())
    names = sorted({n for n in r.stdout.decode("utf-8").split("\0") if n})
    names += [n for n in BUILT if n not in names]
    return [n for n in names if os.path.isfile(os.path.join(ROOT, n))]


def self_test():
    # The bad samples are assembled from pieces so that this file passes its own scan.
    zh = "\u4e2d\u6587"
    dot, colon, at = ".", ":", "@"
    deny = [(w, deny_pattern(w)) for w in ("pix", "My Home", zh)]
    bad = [
        ("ip", dot.join(["10", "1", "2", "3"])),
        ("ip", "http://" + dot.join(["192", "168", "2", "50"]) + "/edit"),
        ("ip", dot.join(["172", "31", "0", "9"]) + "."),
        ("ip", dot.join(["169", "254", "7", "7"])),
        ("mac", colon.join(["24", "6F", "28", "0a", "0b", "0c"])),
        ("mac", "-".join(["24", "6f", "28", "0a", "0b", "0c"])),
        ("mac", dot.join(["246f", "280a", "0b0c"])),
        ("mac", '"mac":"' + "246f28" + '0a0b0c"'),
        ("host", "http://panel" + ".local/"),
        ("host", "wled" + "-desk"),
        ("host", "WLED" + "-A1B2C3"),
        ("home", "C:" + r"\Users" + r"\someone\x"),
        ("home", '"C:' + r"\\Users" + r'\\someone"'),
        ("home", "/c" + "/Users" + "/someone/x"),
        ("home", "/home" + "/someone/x"),
        ("email", "someone" + at + "example.org"),
        ("cjk", "// " + zh),
        ("cjk", "t('" + zh + "')"),
        ("cjk", "I18N.add({ 'a': 'b' }); // " + zh),
        ("cjk", "I18N.add({\n// " + zh + "\n'a': 'b' });"),
        ("deny", "hello pix_x"),
        ("deny", "ssid: my home"),
        ("deny", "x" + zh + "x"),
    ]
    good = [
        "127.0.0.1 0.0.0.0 192.0.2.7 198.51.100.7 203.0.113.7 http://<device>/edit http://wled-<xxxxxx>.local/",
        "172.32.0.1 8.8.8.8 version 10.0.26300.1 and 1.2.3",
        "aabbccddeeff aa:bb:cc:dd:ee:ff 00:00:00:00:00:00 202612250149",
        "123e4567-e89b-12d3-a456-426614174000",
        "localStorage.getItem(x); WLED-compatible; mock_wled.py; <name>.local",
        "C:\\Users\\<name>\\x ~/x /home/ $HOME/x",
        "noreply" + at + "example.org 1+user" + at + "users.noreply.github.com icon" + at + "2x.png",
        "I18N.add({ 'Save (all)': '" + zh + "', \"It's\": `" + zh + "` });",
        "const r = /[/'\"]/; I18N.add({\n  // plain comment\n  Save: '" + zh + "',\n});",
        "pixel pixels Automatrix",
    ]
    fails = 0

    def expect(label, ok):
        nonlocal fails
        if not ok:
            fails += 1
            print(f"FAILED  {label}")

    for rule, text in bad:
        expect(f"{rule} not found in {ascii(text)}", rule in {r for _, r, _ in scan_text("src/js/x.js", text, deny)})
    for text in good:
        # The Chinese deny word would hit the dictionary samples, so only the other two are used here.
        got = scan_text("src/js/x.js", text, deny[:2])
        expect(f"{ascii(got)} reported in {ascii(text)}", not got)
    entry = "I18N.add({ 'a': '" + zh + "' });"
    page = "<html><script>\n" + entry + "\n</script>"
    placed = [
        ("dictionary in a file that may not hold one", "docs/x.md", entry, 1),
        ("dictionary in the built page", BUILT[0], page, 0),
        ("text outside the script of the built page", BUILT[0], page + zh, 1),
        ("file name", "docs/" + zh + ".md", "", 1),
    ]
    for label, name, text, count in placed:
        expect(label, len(scan_text(name, text, [])) == count)
    expect("line number", [f[0] for f in scan_text("a.txt", "x\ny\n" + bad[0][1], [])] == [3])
    total = len(bad) + len(good) + len(placed) + 1
    print(f"self-test: {total - fails} of {total} passed")
    return 1 if fails else 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--deny", action="append", default=[], metavar="WORD", help="also reject this word (repeatable)")
    ap.add_argument("--self-test", action="store_true", help="test the scanner on built-in samples and exit")
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")
    if a.self_test:
        return self_test()

    words = [w.strip() for w in a.deny]
    path = os.path.join(ROOT, DENY_FILE)
    if os.path.exists(path):
        with open(path, encoding="utf-8-sig") as f:
            words += [s for s in map(str.strip, f) if not s.startswith("#")]
    deny = [(w, deny_pattern(w)) for w in dict.fromkeys(words) if w]

    try:
        names = published()
    except (OSError, RuntimeError) as e:
        print(f"check_privacy: cannot list the files with git: {e}", file=sys.stderr)
        return 2
    count, images, binary = 0, [], []
    for name in names:
        if name == DENY_FILE:
            print(f"{name}:0: deny: this file is private; add it to .gitignore")
            count += 1
            continue
        with open(os.path.join(ROOT, name), "rb") as f:
            data = f.read()
        # Of images and binary files only the name is scanned.
        text = ""
        if name.lower().endswith(IMAGES):
            images.append(name)
        elif b"\0" in data:
            binary.append(name)
        else:
            try:
                text = data.decode("utf-8")
            except UnicodeDecodeError:
                binary.append(name)
        for line, rule, what in scan_text(name, text, deny):
            print(f"{name}:{line}: {rule}: {what}")
            count += 1
    for name in images:
        print(f"review by eye: {name}")
    for name in binary:
        print(f"skipped, not UTF-8 text: {name}")
    for name in BUILT:
        if name not in names:
            print(f"not built, not scanned: {name}")
    if not deny:
        print(f"note: no deny words given; put the device, Wi-Fi and personal names in {DENY_FILE}")
    print(f"{len(names)} files, {len(deny)} deny words, {count} findings")
    return 1 if count else 0


if __name__ == "__main__":
    sys.exit(main())
