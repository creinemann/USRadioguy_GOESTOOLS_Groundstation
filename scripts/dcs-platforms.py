#!/usr/bin/env python3
"""dcs-platforms.py - choose which GOES DCS platforms goesproc saves.

The GOES Data Collection System carries reports from tens of thousands of
river gauges, rain gauges and weather stations. goesproc saves only the
platforms listed in dcs-platforms.txt. This script makes that list from:

  * where the platforms are   (a radius around a point, or whole states)
  * what they measure         (river level, rain, temperature, wind, ...)

The platform locations and sensors come from the NWS Hydrometeorological
Automated Data System (HADS) list, downloaded once a week (needs internet).

  dcs-platforms.py --dir /home/pi/goes/goes19/dcs --update    # download HADS list
  dcs-platforms.py --dir DIR --build                         # settings -> filter
  dcs-platforms.py --dir DIR --lat 43.45 --lon -88.62 --radius 150 \\
                   --measure river,rain --build              # save settings + build
  dcs-platforms.py --dir DIR --states WI,MN --measure all --build

Files in DIR:
  platforms.json      every HADS platform (made by --update; used by Earth Lab)
  dcs-settings.json   area and measurements (the Earth Lab DCS page writes this)
  dcs-platforms.txt   the address list goesproc reads (re-read automatically)

Copyright 2026 Carl Reinemann (USRadioguy). GPL v3.
Platform list: NOAA/NWS HADS, https://hads.ncep.noaa.gov
"""
import argparse, json, math, os, sys, time, urllib.request

HADS_URL = "https://hads.ncep.noaa.gov/compressed_defs/all_dcp_defs.txt"
MAX_AGE = 7 * 86400

# SHEF physical-element codes grouped the way people think about them.
MEASURE = {
    "river":    ("River / stream level and flow", ["HG", "HT", "HR", "QR", "QT", "HM"]),
    "lake":     ("Lake / reservoir level",        ["HP", "HL", "LS"]),
    "rain":     ("Rain / precipitation",          ["PC", "PP", "PN", "PR"]),
    "airtemp":  ("Air temperature",               ["TA", "TX", "TN"]),
    "watertemp": ("Water temperature",            ["TW"]),
    "wind":     ("Wind",                          ["US", "UD", "UG", "UP", "UR"]),
    "humidity": ("Humidity / dew point",          ["XR", "TD"]),
    "pressure": ("Air pressure",                  ["PA", "PL"]),
    "snow":     ("Snow depth / water",            ["SD", "SW", "SF"]),
    "soil":     ("Soil moisture / temperature",   ["MW", "MS", "MV", "TV", "TS"]),
    "solar":    ("Solar radiation",               ["RW", "RI", "RS"]),
    "quality":  ("Water quality",                 ["WC", "WP", "WO", "WT", "WV"]),
}

DEFAULT_SETTINGS = {"area": "radius", "lat": None, "lon": None, "radius_km": 150,
                    "states": [], "measure": ["river", "rain"], "add": [], "remove": []}


def log(msg):
    print("dcs-platforms: " + msg, flush=True)


def dms(text):
    """'43 26 42' or '-88 37 21' -> decimal degrees."""
    parts = text.split()
    if not parts:
        raise ValueError("empty")
    deg = float(parts[0])
    sign = -1 if parts[0].startswith("-") else 1
    mins = float(parts[1]) if len(parts) > 1 else 0
    secs = float(parts[2]) if len(parts) > 2 else 0
    return sign * (abs(deg) + mins / 60 + secs / 3600)


def parse_hads(text):
    """HADS line: NESDIS id | NWSLI | owner | state | HSA | lat | lon |
    first transmission | interval | name | decode mode | then groups of
    5: SHEF code | interval | offset | base elevation | correction."""
    out = {}
    for line in text.splitlines():
        f = [x.strip() for x in line.split("|")]
        if len(f) < 10 or len(f[0]) != 8:
            continue
        try:
            int(f[0], 16)
            lat, lon = dms(f[5]), dms(f[6])
        except ValueError:
            continue
        pe, sensors = [], []
        i = 11
        while i < len(f) and f[i]:
            code = f[i][:2].upper()
            if code and code not in pe:
                pe.append(code)
            # every sensor in transmission order: SHEF code, minutes between
            # readings, minutes before transmission, base elevation, correction
            def num(k):
                try:
                    return float(f[k]) if k < len(f) and f[k] != "" else 0
                except ValueError:
                    return 0
            sensors.append([f[i].upper(), num(i + 1), num(i + 2), num(i + 3), num(i + 4)])
            i += 5
        out[f[0].upper()] = {
            "id": f[1], "owner": f[2], "state": f[3], "name": f[9],
            "lat": round(lat, 4), "lon": round(lon, 4), "pe": pe,
            "mode": f[10] if len(f) > 10 else "", "int": f[8], "s": sensors,
        }
    return out


def update(d, force=False):
    path = os.path.join(d, "platforms.json")
    if not force and os.path.exists(path) and time.time() - os.path.getmtime(path) < MAX_AGE:
        log("platform list is less than a week old - not downloading")
        return True
    log("downloading the NWS HADS platform list ...")
    try:
        req = urllib.request.Request(HADS_URL, headers={"User-Agent": "USRadioguy-goestools"})
        text = urllib.request.urlopen(req, timeout=120).read().decode("latin-1")
    except Exception as e:
        log("download failed: %s" % e)
        return False
    plats = parse_hads(text)
    if len(plats) < 1000:
        log("only %d platforms parsed - keeping the old list" % len(plats))
        return False
    doc = {"updated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
           "source": HADS_URL,
           "measure": {k: {"label": v[0], "codes": v[1]} for k, v in MEASURE.items()},
           "platforms": plats}
    tmp = path + ".tmp"
    with open(tmp, "w") as fh:
        json.dump(doc, fh, separators=(",", ":"))
    os.replace(tmp, path)
    log("saved %d platforms to %s" % (len(plats), path))
    # New platforms may now fall inside the chosen area
    if os.path.exists(os.path.join(d, "dcs-settings.json")):
        build(d)
    return True


def km(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = (math.sin((p2 - p1) / 2) ** 2 +
         math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2)
    return 6371.0 * 2 * math.asin(min(1.0, math.sqrt(a)))


def select(plats, s):
    codes = set()
    measure = s.get("measure") or []
    every = "all" in measure
    for m in measure:
        if m in MEASURE:
            codes.update(MEASURE[m][1])
    states = set(x.upper() for x in s.get("states") or [])
    chosen = []
    for addr, p in plats.items():
        if s.get("area") == "states":
            if p["state"].upper() not in states:
                continue
        else:
            if s.get("lat") is None or s.get("lon") is None:
                continue
            if km(s["lat"], s["lon"], p["lat"], p["lon"]) > float(s.get("radius_km") or 0):
                continue
        if not every and not codes.intersection(p["pe"]):
            continue
        chosen.append(addr)
    chosen = set(chosen)
    chosen.update(a.upper() for a in s.get("add") or [])
    chosen.difference_update(a.upper() for a in s.get("remove") or [])
    return sorted(chosen)


def build(d):
    sp = os.path.join(d, "dcs-settings.json")
    pp = os.path.join(d, "platforms.json")
    s = dict(DEFAULT_SETTINGS)
    if os.path.exists(sp):
        with open(sp) as fh:
            s.update(json.load(fh))
    if not os.path.exists(pp):
        log("no platforms.json yet - run with --update first")
        return False
    with open(pp) as fh:
        plats = json.load(fh)["platforms"]
    chosen = select(plats, s)
    lines = ["# GOES DCS platforms goesproc saves - made by dcs-platforms.py",
             "# %s" % time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())]
    for a in chosen:
        p = plats.get(a, {})
        lines.append("%s  %s %s %s" % (a, p.get("id", ""), p.get("state", ""), p.get("name", "")))
    tmp = os.path.join(d, "dcs-platforms.txt.tmp")
    with open(tmp, "w") as fh:
        fh.write("\n".join(lines) + "\n")
    os.replace(tmp, os.path.join(d, "dcs-platforms.txt"))
    log("%d platform(s) selected" % len(chosen))
    return True


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dir", required=True, help="the DCS data folder, e.g. /home/pi/goes/goes19/dcs")
    ap.add_argument("--update", action="store_true", help="download the HADS list (weekly)")
    ap.add_argument("--force", action="store_true", help="download even if the list is new")
    ap.add_argument("--build", action="store_true", help="write dcs-platforms.txt from the settings")
    ap.add_argument("--hads", help="use a saved HADS file instead of downloading")
    ap.add_argument("--lat", type=float)
    ap.add_argument("--lon", type=float)
    ap.add_argument("--radius", type=float, help="km")
    ap.add_argument("--states", help="e.g. WI,MN,IL")
    ap.add_argument("--measure", help="comma list: all," + ",".join(MEASURE))
    ap.add_argument("--if-new", action="store_true",
                    help="with --lat/--lon/...: only write settings if there are none yet (installer)")
    ap.add_argument("--no-build", action="store_true", help="save settings without building the list")
    a = ap.parse_args()

    os.makedirs(a.dir, exist_ok=True)
    ok = True
    if a.hads:
        with open(a.hads, encoding="latin-1") as fh:
            plats = parse_hads(fh.read())
        doc = {"updated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "source": a.hads,
               "measure": {k: {"label": v[0], "codes": v[1]} for k, v in MEASURE.items()},
               "platforms": plats}
        with open(os.path.join(a.dir, "platforms.json"), "w") as fh:
            json.dump(doc, fh, separators=(",", ":"))
        log("saved %d platforms" % len(plats))
    elif a.update:
        ok = update(a.dir, a.force)

    sp = os.path.join(a.dir, "dcs-settings.json")
    if a.if_new and os.path.exists(sp):
        pass
    elif any(v is not None for v in (a.lat, a.lon, a.radius, a.states, a.measure)):
        s = dict(DEFAULT_SETTINGS)
        if os.path.exists(sp):
            with open(sp) as fh:
                s.update(json.load(fh))
        if a.states:
            s["area"] = "states"
            s["states"] = [x.strip().upper() for x in a.states.split(",") if x.strip()]
        if a.lat is not None or a.lon is not None or a.radius is not None:
            s["area"] = "radius"
            if a.lat is not None:
                s["lat"] = a.lat
            if a.lon is not None:
                s["lon"] = a.lon
            if a.radius is not None:
                s["radius_km"] = a.radius
        if a.measure:
            s["measure"] = [x.strip() for x in a.measure.split(",") if x.strip()]
        with open(sp, "w") as fh:
            json.dump(s, fh, indent=1)
        a.build = not a.no_build

    if a.build and not a.no_build:
        ok = build(a.dir) and ok
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
