#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""Run tools/devcheck.py against the mock device: healthy, broken, and failing half way.

    python tests/test_devcheck.py
"""
import os, subprocess, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e_lib import Mock, ROOT  # noqa: E402

results = []


def check(name, good, output=""):
    results.append(bool(good))
    print(("ok    " if good else "FAIL  ") + name, flush=True)
    if not good:
        print("      | " + output.replace("\n", "\n      | "))


def devcheck(m, *args):
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "devcheck.py"), "--host", m.url.split("//")[1], *args],
                       capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
    return r.returncode, r.stdout + r.stderr


def snapshot(m):
    s = m.state()
    return {k: s["state"][k] for k in ("on", "bri", "ps", "pl", "seg")}, s["files"], s["presets"], s["cfg"]


def main():
    m = Mock()
    post = lambda o: m.http.post(m.url + "/json/state", json=o, timeout=5)
    try:
        code, out = devcheck(m)
        check("healthy device passes", code == 0 and "FAIL" not in out and "formula" in out, out)
        check("read-only run sends no write", not [e for e in m.log() if e["method"] == "POST" or "delete" in e["path"]])

        before = snapshot(m)
        code, out = devcheck(m, "--write")
        print("      | " + out.strip().replace("\n", "\n      | "))
        check("round trip passes", code == 0, out)
        check("... and leaves nothing behind", snapshot(m) == before, out)
        check("... having really written", len(m.log("/upload")) == 3 and len(m.log("/json/cfg")) >= 3, out)

        post({"seg": {"id": 1, "stop": 0}})
        post({"on": False, "seg": {"id": 0, "sx": 0, "fx": 6}})
        before = snapshot(m)
        code, out = devcheck(m, "--write")
        check("round trip from an unsaved state with the light off", code == 0 and snapshot(m) == before and before[0]["ps"] == -1, out)

        post({"ps": 3, "on": True})
        time.sleep(0.2)
        code, out = devcheck(m, "--write")
        check("round trip while a playlist runs", code == 0 and m.state()["state"]["pl"] == 3, out)

        m.reset()
        before = snapshot(m)
        m.set(fail_next="/upload")
        code, out = devcheck(m, "--write")
        check("failed upload is reported, nothing left behind", code == 1 and snapshot(m) == before, out)

        post({"seg": {"id": 0, "i": [0, "FF0000"]}})
        n = len(m.log("/upload"))
        code, out = devcheck(m, "--write")
        check("refuses when hand-set pixels would be lost", code == 1 and "hand-set" in out and len(m.log("/upload")) == n, out)

        for kw, text in (({"ver": "0.15.0"}, "firmware"), ({"matrix": False}, "2D matrix"), ({"matrix": {"w": 8, "h": 8}}, "16x16"),
                         ({"no_effects": ["Image"]}, "Image effect"), ({"maxpwr": 0}, "limiter"), ({"free_blocks": 3}, "free storage")):
            m.reset()
            m.set(**kw)
            code, out = devcheck(m, "--write")
            bad = [line for line in out.splitlines() if line.startswith("FAIL")]
            check(f"reports {kw} and does not write", code == 1 and any(text in b for b in bad) and not m.log("/upload"), out)
        env = {k: v for k, v in os.environ.items() if k != "AUTOMATRIX_HOST"}
        r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "devcheck.py")], capture_output=True, env=env)
        check("an address is required", r.returncode == 1 and b"--host" in r.stderr)
        check("the mock printed no error", not m.output, "".join(m.output))
    finally:
        m.close()
    bad = results.count(False)
    print(f"{len(results) - bad}/{len(results)} passed" + (f", {bad} FAILED" if bad else ""))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
