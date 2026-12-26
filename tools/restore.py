#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""Write a backup made by backup.py back to a WLED device.

    python tools/restore.py --host <device-ip>                        # dry run: only list what would be done
    python tools/restore.py --host <device-ip> --apply                # restore pictures and presets.json
    python tools/restore.py --host <device-ip> --apply --with-config  # also cfg.json; the device restarts
    python tools/restore.py backup/<timestamp> --host <device-ip> --apply

The environment variable AUTOMATRIX_HOST can be set instead of --host.

Notes
    * Without a directory, the backup named in backup/LATEST is used.
    * Pictures and presets.json can be restored at any time, without a restart.
    * Files on the device that are not in the backup are left alone.
    * cfg.json does not contain the Wi-Fi password (the firmware does not give it out). After a restore
      the device keeps using the password it has stored.
"""
import argparse, json, os, sys, time, urllib.request, uuid

IMAGE_EXT = (".gif", ".png", ".jpg", ".jpeg", ".bmp")
SKIP = {"cfg.json", "bkp.cfg.json", "wsec.json", "version-info.json", "pftools.json", "presets.json"}


def upload(host, name, data):
    boundary = uuid.uuid4().hex
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"data\"; filename=\"/{name}\"\r\n"
            f"Content-Type: application/octet-stream\r\n\r\n").encode() + data + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(f"http://{host}/upload", data=body, method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.status, r.read().decode("utf-8", "replace")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("backup", nargs="?", help="backup directory (default: the one named in backup/LATEST)")
    ap.add_argument("--host", default=os.environ.get("AUTOMATRIX_HOST"), help="device address (or set AUTOMATRIX_HOST)")
    ap.add_argument("--apply", action="store_true", help="write to the device (without it: dry run)")
    ap.add_argument("--with-config", action="store_true", help="also restore cfg.json (the device restarts)")
    args = ap.parse_args()
    if not args.host:
        ap.error("no device address: pass --host <device-ip> or set AUTOMATRIX_HOST")
    sys.stdout.reconfigure(errors="backslashreplace")

    bdir = args.backup
    if not bdir:
        home = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "backup")
        latest = os.path.join(home, "LATEST")
        if not os.path.exists(latest):
            sys.exit("restore: backup/LATEST does not exist; name a backup directory")
        with open(latest) as f:
            bdir = os.path.join(home, f.read().strip())
    fs = os.path.join(bdir, "fs")
    if not os.path.isdir(fs):
        sys.exit(f"restore: not found: {fs}")

    names = sorted(os.listdir(fs))
    # Pictures first, then other user files (fonts, ledmaps, pages), then the presets that refer to them.
    plan = [n for n in names if n.lower().endswith(IMAGE_EXT)]
    plan += [n for n in names if n not in SKIP and n not in plan]
    if "presets.json" in names:
        with open(os.path.join(fs, "presets.json"), encoding="utf-8") as f:
            try:
                json.load(f)
            except ValueError as e:
                sys.exit(f"restore: presets.json in the backup is not valid JSON, nothing was written: {e}")
        plan.append("presets.json")
    # The configuration goes last because uploading it restarts the device.
    config = args.with_config and "cfg.json" in names
    if config:
        plan.append("cfg.json")
    elif args.with_config:
        print("note: this backup has no cfg.json")

    print(f"Backup: {bdir}\nDevice: http://{args.host}\n")
    for n in plan:
        with open(os.path.join(fs, n), "rb") as f:
            data = f.read()
        if not args.apply:
            print(f"  [dry run] would upload {n} ({len(data)} B)")
            continue
        status, text = upload(args.host, n, data)
        print(f"  {n:32} {len(data):>6} B -> {status} {text.strip()[:40]}")
        time.sleep(0.5)
    if not args.apply:
        print("\nThis was a dry run; nothing was written. Add --apply to write.")
    elif config:
        print("\nRestore finished. The device is restarting; it should be back in about 10 seconds.")
    else:
        print("\nRestore finished. Reload the web page to see the presets.")


if __name__ == "__main__":
    sys.exit(main())
