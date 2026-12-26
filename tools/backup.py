#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""Back up everything a WLED device lets us read. Read-only: nothing on the device is changed.

    python tools/backup.py --host <device-ip>    # writes backup/<timestamp>/

The environment variable AUTOMATRIX_HOST can be set instead of --host.

What is saved
    fs/            every file in the device's file system (presets.json, cfg.json, pictures, ...),
                   byte for byte, with its size checked against the device's listing
    json/          snapshots of /json/state, info, effects, palettes, fxdata and others
    ui/            unpacked copies of the web pages built into the firmware, for offline reading
    manifest.json  list of files with SHA-256 checksums

backup/LATEST names the newest backup; restore.py uses it by default.

Passwords (Wi-Fi and others) are in wsec.json on the device. The firmware does not let anyone read that
file over HTTP, so they are not in the backup. The backup does contain the Wi-Fi name and hardware
addresses: do not share or commit it.
"""
import argparse, gzip, hashlib, json, os, sys, time, urllib.parse, urllib.request

JSON_ENDPOINTS = ["state", "info", "si", "effects", "palettes", "fxdata", "nodes", "net", "cfg"]
UI_PAGES = ["", "settings", "pixelforge.htm", "liveview", "edit", "cpal.htm", "update",
            "common.js", "iro.js", "style.css"]


def get(host, path, raw=False, timeout=20, retries=3):
    """GET a path. raw: return the bytes as sent, without unpacking gzip."""
    url = f"http://{host}{path}"
    last = None
    for i in range(retries):
        try:
            with urllib.request.urlopen(url, timeout=timeout) as r:
                data = r.read()
                if not raw and (r.headers.get("Content-Encoding") == "gzip" or data[:2] == b"\x1f\x8b"):
                    try:
                        data = gzip.decompress(data)
                    except OSError:
                        pass
                return data
        except Exception as e:
            # An ESP32 drops a connection now and then; trying again is enough.
            last = e
            time.sleep(0.6 * (i + 1))
    raise RuntimeError(f"GET {url} failed: {last}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--host", default=os.environ.get("AUTOMATRIX_HOST"), help="device address (or set AUTOMATRIX_HOST)")
    ap.add_argument("--out", help="output directory (default: backup/<timestamp>)")
    args = ap.parse_args()
    if not args.host:
        ap.error("no device address: pass --host <device-ip> or set AUTOMATRIX_HOST")
    # File names on the device may not be printable in the console's encoding.
    sys.stdout.reconfigure(errors="backslashreplace")

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    home = os.path.join(root, "backup")
    out = os.path.abspath(args.out or os.path.join(home, time.strftime("%Y%m%d-%H%M%S")))

    manifest = {"host": args.host, "taken_at": time.strftime("%Y-%m-%d %H:%M:%S"), "files": []}
    ok = True

    def save(sub, name, data, expect=None):
        nonlocal ok
        with open(os.path.join(out, sub, name), "wb") as f:
            f.write(data)
        entry = {"path": f"{sub}/{name}", "size": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        flag = ""
        if expect is not None:
            entry["device_size"] = expect
            entry["verified"] = expect == len(data)
            ok = ok and entry["verified"]
            flag = "  OK" if entry["verified"] else f"  SIZE MISMATCH, device says {expect} B"
        manifest["files"].append(entry)
        print(f"  {sub}/{name:32} {len(data):>7} B{flag}")

    print(f"[1/3] file system  http://{args.host}/edit?list=/")
    listing = json.loads(get(args.host, "/edit?list=/"))
    for sub in ("fs", "json", "ui"):
        os.makedirs(os.path.join(out, sub), exist_ok=True)
    for e in listing:
        name = e["name"].lstrip("/")
        time.sleep(0.25)
        save("fs", name, get(args.host, "/" + urllib.parse.quote(name), raw=True), expect=e.get("size"))

    print("[2/3] JSON interfaces")
    for ep in JSON_ENDPOINTS:
        time.sleep(0.2)
        save("json", f"{ep}.json", get(args.host, f"/json/{ep}"))

    print("[3/3] built-in web pages")
    for page in UI_PAGES:
        time.sleep(0.2)
        try:
            save("ui", page or "index", get(args.host, f"/{page}"))
        except Exception as e:
            print(f"  ui/{page}: skipped ({e})")

    with open(os.path.join(out, "json", "info.json"), "rb") as f:
        info = json.load(f)
    manifest["device"] = {k: info.get(k) for k in ("ver", "vid", "cn", "release", "arch", "mac", "ip", "name")}
    manifest["device"]["matrix"] = info.get("leds", {}).get("matrix")
    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    # LATEST holds a directory name inside backup/, so a backup written elsewhere must not change it.
    if os.path.normcase(os.path.dirname(out)) == os.path.normcase(home):
        with open(os.path.join(home, "LATEST"), "w") as f:
            f.write(os.path.basename(out))

    verdict = "complete, all file sizes match" if ok else "finished, but some sizes do not match; run it again"
    print(f"\nBackup {verdict}: {out}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
