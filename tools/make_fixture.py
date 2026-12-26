#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright The Automatrix Authors
"""Turn a private device backup into the sanitised fixture that tools/mock_wled.py starts from.

    python tools/make_fixture.py <backup-dir>        # writes tests/fixtures/wled16.json

<backup-dir> holds json/{info,state,cfg,effects,fxdata,palettes}.json as written by tools/backup.py.
Every value that identifies a device, a network or a person is replaced. Effect metadata is reduced to
its structure: which slider, option and colour slots exist, whether a palette is used, and the flags.
The presets are neutral ones defined here; nothing is taken from the backup's presets or pictures.
The script refuses to write the file if any replaced value is still found in the result.
"""
import copy, json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "tests", "fixtures", "wled16.json")

# (document, path, new value). A path that does not exist in the backup is skipped.
REPLACE = [
    ("info", "name", "Automatrix Test"),
    ("info", "mac", "aabbccddeeff"),
    ("info", "ip", "192.0.2.16"),
    ("info", "deviceId", "0" * 42),
    ("info", "bootloaderSHA256", "0" * 64),
    ("info", "wifi.bssid", "aa:bb:cc:dd:ee:ff"),
    ("info", "wifi.rssi", -60),
    ("info", "wifi.signal", 80),
    ("info", "wifi.channel", 6),
    ("info", "lip", ""),
    ("info", "uptime", 0),
    ("info", "time", "1970-1-1, 00:00:00"),
    ("info", "u", {}),
    ("info", "leds.bootps", 1),
    ("cfg", "id.mdns", "automatrix-test"),
    ("cfg", "id.name", "Automatrix Test"),
    ("cfg", "nw.ins", [{"ssid": "test-network", "pskl": 0, "bssid": "", "ip": [0, 0, 0, 0],
                        "gw": [0, 0, 0, 0], "sn": [255, 255, 255, 0]}]),
    ("cfg", "nw.linked_remote", []),
    ("cfg", "nw.dns", [192, 0, 2, 1]),
    ("cfg", "ap.ssid", "test-ap"),
    ("cfg", "ap.pskl", 0),
    ("cfg", "ap.chan", 1),
    ("cfg", "ap.ip", [192, 0, 2, 4]),
    ("cfg", "ota.pskl", 0),
    ("cfg", "if.mqtt.broker", ""),
    ("cfg", "if.mqtt.user", ""),
    ("cfg", "if.mqtt.pskl", 0),
    ("cfg", "if.mqtt.cid", "WLED-ddeeff"),
    ("cfg", "if.mqtt.topics", {"device": "wled/ddeeff", "group": "wled/all"}),
    ("cfg", "if.hue.ip", [192, 0, 2, 0]),
    ("cfg", "if.ntp.tz", 0),
    ("cfg", "if.ntp.offset", 0),
    ("cfg", "if.ntp.ln", 0),
    ("cfg", "if.ntp.lt", 0),
    ("cfg", "timers.ins", []),
    ("cfg", "def.ps", 1),
    ("cfg", "def.bri", 128),
]


def replace(doc, path, new):
    """Set doc[path] = new and return the old value, or None when the path does not exist."""
    *parents, last = path.split(".")
    for k in parents:
        doc = doc.get(k)
        if not isinstance(doc, dict):
            return None
    if last not in doc:
        return None
    old, doc[last] = doc[last], new
    return old


def strings(v):
    if isinstance(v, str):
        yield v
    elif isinstance(v, dict):
        for x in v.values():
            yield from strings(x)
    elif isinstance(v, list):
        for x in v:
            yield from strings(x)


def generic(meta):
    """'Speed,,Size;Fg,Bg;!;12;sx=9' -> '!,,!;!,!;!;12': structure and flags only, no labels, no defaults."""
    fields = meta.split(";")
    mark = lambda f, n: ",".join("!" if s else "" for s in f.split(",")[:n])
    out = [mark(f, n) for f, n in zip(fields, (8, 3, 1))]
    # One firmware entry has a default ("pal=11") where the flags belong; that is not a flag.
    return ";".join(out + ["" if "=" in f else f for f in fields[3:4]])


def segment(sid, fx, w, h, **kw):
    s = {"id": sid, "start": 0, "stop": w, "startY": 0, "stopY": h, "grp": 1, "spc": 0, "of": 0, "on": True,
         "frz": False, "bri": 255, "cct": 127, "set": 0, "col": [[255, 160, 0], [0, 0, 0], [0, 0, 0]], "fx": fx,
         "sx": 128, "ix": 128, "pal": 0, "c1": 128, "c2": 128, "c3": 16, "sel": sid == 0, "rev": False,
         "mi": False, "rY": False, "mY": False, "tp": False, "o1": False, "o2": False, "o3": False, "si": 0,
         "m12": 0, "bm": 0}
    s.update(kw)
    return s


def presets(effects, w, h, maxseg):
    fx = effects.index
    pad = lambda segs: segs + [{"stop": 0}] * (maxseg - len(segs))
    return {
        "0": {},
        "1": {"on": True, "bri": 96, "transition": 0, "mainseg": 0, "n": "Demo picture", "seg": pad([
            segment(0, fx("Image"), w, h, n="demo.gif", ix=0),
            segment(1, fx("Metaballs"), w, h, n="Overlay", col=[[255, 255, 255], [0, 0, 0], [0, 0, 0]], bm=12)])},
        "2": {"on": True, "bri": 64, "transition": 0, "mainseg": 0, "n": "Demo effect", "seg": pad([
            segment(0, fx("Plasma"), w, h, pal=11)])},
        "3": {"on": True, "n": "Demo playlist", "playlist": {
            "ps": [1, 2], "dur": [100, 100], "transition": [0, 0], "repeat": 0, "end": 0, "r": False}},
    }


def main():
    if len(sys.argv) != 2 or sys.argv[1].startswith("-"):
        print(__doc__)
        return 1
    load = lambda n: json.load(open(os.path.join(sys.argv[1], "json", n + ".json"), encoding="utf-8"))
    docs = {n: load(n) for n in ("info", "state", "cfg")}
    effects, palettes = load("effects"), load("palettes")
    old_names = [s.get("n", "") for s in docs["state"]["seg"]]
    secrets = set(old_names)
    for doc, path, new in REPLACE:
        old = replace(docs[doc], path, copy.deepcopy(new))
        if old is None:
            print(f"  absent    {doc}.{path}")
            continue
        print(f"  replaced  {doc}.{path}")
        if path != "u":
            secrets.update(strings(old))
        if path == "mac":
            secrets.add(old[-6:])
    m = docs["info"]["leds"]["matrix"]
    demo = presets(effects, m["w"], m["h"], docs["info"]["leds"]["maxseg"])
    # The state shows the demo preset, so that no segment name or colour of the backup remains.
    docs["state"].update({k: v for k, v in demo["1"].items() if k not in ("seg", "n")}, ps=1, pl=-1,
                         seg=[s for s in demo["1"]["seg"] if "id" in s])
    print("  replaced  state.seg (names, colours, settings)")
    fixture = {"_": "Generated by tools/make_fixture.py. SPDX-License-Identifier: Apache-2.0", **docs,
               "effects": effects, "fxdata": [generic(x) for x in load("fxdata")], "palettes": palettes,
               "presets": demo}
    text = json.dumps(fixture, ensure_ascii=False, separators=(",", ":")).replace(',"', ',\n"')
    # Short values and WLED's own defaults ("wled/all") cannot identify anybody.
    keep = {"wled/all", "1970-1-1, 00:00:00", "WLED-AP"}
    leaks = [s for s in secrets if len(s) >= 5 and s not in keep and s.lower() in text.lower()]
    if leaks:
        print(f"make_fixture: {len(leaks)} replaced value(s) still present, nothing written")
        return 1
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write(text + "\n")
    print(f"wrote {os.path.relpath(OUT, ROOT)}: {len(effects)} effects, {len(palettes)} palettes, {len(text):,} B")
    return 0


if __name__ == "__main__":
    sys.exit(main())
