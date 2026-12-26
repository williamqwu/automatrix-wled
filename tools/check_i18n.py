#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""Compare the English source strings with the Chinese dictionary.

    python tools/check_i18n.py                 # report missing translations and unused entries
    python tools/check_i18n.py --list          # print every source string
    python tools/check_i18n.py --src some/dir  # check another tree (index.html and js/*.js below it)

Source strings are
    * string literals passed to t( in js/*.js, including both branches of t(cond ? 'a' : 'b');
    * the first string of a `why: ['text', ...args]` list, which is handed to t() later;
    * data-t attributes in index.html (the attribute value, or the element text when it has no value).
Dictionary entries are the keys of the objects passed to I18N.add({...}).

A dictionary entry that is not a source string but does occur as a string literal elsewhere is taken to be
used through a variable and is not reported. Calls of t() with a computed argument cannot be checked; they
are listed for review. Exit code: 1 when a translation is missing, otherwise 0.
"""
import argparse, collections, glob, os, re, sys
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# kind: 'com' 'str' 'tpl' (template without substitutions) 'part' (piece of a template) 're' 'id' 'num' 'op'
# value: decoded text for str/tpl, source text otherwise. pos/end: offsets in the source.
Tok = collections.namedtuple("Tok", "kind value pos end")

ID = re.compile(r"[A-Za-z_$][\w$]*")
NUM = re.compile(r"\d[\w.]*")
REGEX = re.compile(r"/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\[\n])+/[a-z]*")
STRING = re.compile(r"'(?:\\[\s\S]|[^'\\\n])*'|\"(?:\\[\s\S]|[^\"\\\n])*\"")
TPL_PIECE = re.compile(r"(?:\\[\s\S]|\$(?!\{)|[^`\\$])*")
ESC = re.compile(r"\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r\n|[\s\S]))")
BEFORE_REGEX = {"return", "typeof", "case", "in", "of", "delete", "void", "throw", "new", "else", "do", "await", "yield"}
OPEN, CLOSE = ("(", "[", "{", "${"), (")", "]", "}")


def unescape(s):
    def one(m):
        code = m[1] or m[2] or m[3]
        if code:
            return chr(int(code, 16))
        return {"n": "\n", "t": "\t", "r": "\r", "b": "\b", "f": "\f", "v": "\v", "0": "\0",
                "\n": "", "\r\n": ""}.get(m[4], m[4])
    return ESC.sub(one, s)


def tokens(src):
    """Split JavaScript source into tokens. Comments are included."""
    out, i, n = [], 0, len(src)
    braces = []                         # True for a '{' that was opened by '${' in a template
    last = None                         # last token that is not a comment

    def add(kind, value, a, b):
        nonlocal last
        tok = Tok(kind, value, a, b)
        out.append(tok)
        if kind != "com":
            last = tok

    def template(a, first):
        # a: offset just after '`' or after the '}' that closes a substitution
        b = TPL_PIECE.match(src, a).end()
        whole = first and src[b:b + 1] == "`"
        add("tpl" if whole else "part", unescape(src[a:b]), a, b)
        if src.startswith("${", b):
            braces.append(True)
            add("op", "${", b, b + 2)
            return b + 2
        return b + 1

    while i < n:
        c = src[i]
        if c.isspace():
            i += 1
        elif src.startswith("//", i):
            j = src.find("\n", i)
            j = n if j < 0 else j
            add("com", src[i:j], i, j)
            i = j
        elif src.startswith("/*", i):
            j = src.find("*/", i + 2)
            j = n if j < 0 else j + 2
            add("com", src[i:j], i, j)
            i = j
        elif c in "'\"" and (m := STRING.match(src, i)):
            add("str", unescape(m[0][1:-1]), i, m.end())
            i = m.end()
        elif c == "`":
            i = template(i + 1, True)
        elif m := ID.match(src, i):
            add("id", m[0], i, m.end())
            i = m.end()
        elif m := NUM.match(src, i):
            add("num", m[0], i, m.end())
            i = m.end()
        elif c == "/" and (last is None or last.kind == "op" and last.value not in CLOSE
                           or last.kind == "id" and last.value in BEFORE_REGEX) and (m := REGEX.match(src, i)):
            add("re", m[0], i, m.end())
            i = m.end()
        elif c == "}" and braces and braces.pop():
            add("op", "}", i, i + 1)
            i = template(i + 1, False)
        else:
            if c == "{":
                braces.append(False)
            v = "..." if src.startswith("...", i) else c
            add("op", v, i, i + len(v))
            i += len(v)
    return out


def closing(toks, i):
    """Index of the bracket that closes toks[i]."""
    depth = 0
    for j in range(i, len(toks)):
        if toks[j].kind == "op":
            depth += (toks[j].value in OPEN) - (toks[j].value in CLOSE)
            if not depth:
                return j
    return len(toks) - 1


def values(toks):
    return [t.value if t.kind in ("op", "id") else None for t in toks]


def dictionary_ranges(toks):
    """(first, last) token index of the argument list of every I18N.add( call. toks: without comments."""
    v = values(toks)
    for i in range(len(toks) - 3):
        if v[i:i + 4] == ["I18N", ".", "add", "("]:
            yield i + 3, closing(toks, i + 3)


def split_args(toks, a, b):
    """Split toks[a:b] at top-level commas."""
    parts, cur, i = [], [], a
    while i < b:
        if toks[i].kind == "op" and toks[i].value in OPEN:
            j = min(closing(toks, i), b - 1)
            cur += toks[i:j + 1]
            i = j + 1
            continue
        if toks[i].kind == "op" and toks[i].value == ",":
            parts.append(cur)
            cur = []
        else:
            cur.append(toks[i])
        i += 1
    if cur:
        parts.append(cur)
    return parts


def literals(arg):
    """Strings an argument can evaluate to, or None when that cannot be told from the source."""
    v = values(arg)
    if len(arg) % 2 and all(t.kind in ("str", "tpl") for t in arg[::2]) and all(x == "+" for x in v[1::2]):
        return ["".join(t.value for t in arg[::2])]
    # Find the top-level `? :`, skipping `?.` and `??`.
    depth, nested, q, c = 0, 0, None, None
    for k, x in enumerate(v):
        if x in OPEN:
            depth += 1
        elif x in CLOSE:
            depth -= 1
        elif depth == 0 and x == "?" and v[k + 1:k + 2] not in (["?"], ["."]) and v[k - 1] != "?":
            if q is None:
                q = k
            else:
                nested += 1
        elif depth == 0 and x == ":" and q is not None:
            if nested:
                nested -= 1
            else:
                c = k
                break
    if c is None:
        return None
    yes, no = literals(arg[q + 1:c]), literals(arg[c + 1:])
    return None if yes is None or no is None else yes + no


class DataT(HTMLParser):
    def __init__(self):
        super().__init__()
        self.found, self.want = [], None

    def flush(self):
        if self.want:
            line, text = self.want
            self.found.append((" ".join(text.split()), line))
        self.want = None

    def handle_starttag(self, tag, attrs):
        self.flush()
        for k, v in attrs:
            if v and (k == "data-t" or k.startswith("data-t-")):
                self.found.append((v, self.getpos()[0]))
            elif k == "data-t":
                self.want = (self.getpos()[0], "")

    def handle_endtag(self, tag):
        self.flush()

    def handle_data(self, data):
        if self.want:
            self.want = (self.want[0], self.want[1] + data)


def scan(src_dir):
    """Returns (source strings, dictionary, other literals, uncheckable calls); the dicts map text to places."""
    used, entries, other, dynamic = {}, {}, set(), []

    for path in sorted(glob.glob(os.path.join(src_dir, "js", "*.js"))):
        with open(path, encoding="utf-8") as f:
            src = f.read()
        name = os.path.basename(path)
        toks = [t for t in tokens(src) if t.kind != "com"]
        v = values(toks)

        def place(t):
            return f"{name}:{src.count(chr(10), 0, t.pos) + 1}"

        inside = set()
        for a, b in dictionary_ranges(toks):
            inside.update(range(a, b + 1))
            if v[a + 1] != "{":
                dynamic.append((place(toks[a]), "I18N.add( without an object literal"))
                continue
            for pair in split_args(toks, a + 2, closing(toks, a + 1)):
                if len(pair) > 2 and pair[0].kind in ("str", "id", "num") and pair[1].value == ":":
                    entries.setdefault(pair[0].value, []).append(place(pair[0]))
                else:
                    dynamic.append((place(toks[a]), "dictionary entry that is not key: value"))
        for i, t in enumerate(toks):
            if i in inside:
                continue
            if t.kind in ("str", "tpl"):
                other.add(t.value)
            if v[i:i + 2] == ["t", "("] and (i == 0 or v[i - 1] not in (".", "function")):
                args, is_call = split_args(toks, i + 2, closing(toks, i + 1)), True
            elif v[i:i + 3] == ["why", ":", "["]:
                args, is_call = split_args(toks, i + 3, closing(toks, i + 2)), False
            else:
                continue
            if not args:
                continue
            got = literals(args[0])
            if got is None and is_call:
                dynamic.append((place(t), "t(" + " ".join(src[args[0][0].pos:args[0][-1].end].split())[:60] + ")"))
            for text in got or []:
                used.setdefault(text, []).append(place(t))

    page = os.path.join(src_dir, "index.html")
    if os.path.exists(page):
        parser = DataT()
        with open(page, encoding="utf-8") as f:
            parser.feed(f.read())
        parser.flush()
        for text, line in parser.found:
            if text:
                used.setdefault(text, []).append(f"index.html:{line}")
    return used, entries, other, dynamic


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--list", action="store_true", help="print all source strings and exit")
    ap.add_argument("--src", default=os.path.join(ROOT, "src"), help="source directory (default: src)")
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")
    if not os.path.isdir(a.src):
        ap.error(f"no such directory: {a.src}")
    used, entries, other, dynamic = scan(a.src)
    if a.list:
        for text, places in sorted(used.items()):
            print(f"{text!r}  {', '.join(places)}")
        return 0
    missing = sorted(set(used) - set(entries))
    unused = sorted(set(entries) - set(used) - other)
    twice = sorted(k for k, p in entries.items() if len(p) > 1)
    for text in missing:
        print(f"missing    {used[text][0]}  {text!r}")
    for text in unused:
        print(f"unused     {entries[text][0]}  {text!r}")
    for text in twice:
        print(f"duplicate  {', '.join(entries[text])}  {text!r}")
    for where, what in dynamic:
        print(f"unchecked  {where}  {what}")
    print(f"{len(used)} source strings, {len(entries)} dictionary entries: {len(missing)} missing, "
          f"{len(unused)} unused, {len(twice)} duplicate, {len(dynamic)} not checkable")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
