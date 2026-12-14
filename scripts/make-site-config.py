#!/usr/bin/env python3
"""
make-site-config.py - write the Vitality GOES site config for your station.

Reads the goesproc config(s) your receiver(s) use, works out which image
folders goesproc will create, and writes a matching set of:

  web/config/config.ini        paths, location, menus
  web/config/abi.ini           Full Disk menu    (only products you receive)
  web/config/meso.ini          Mesoscale menu    (")
  web/config/nws.ini           NWS graphics
  web/config/emwin.ini         EMWIN graphics + radar loops
  web/config/otheremwin.ini    text products
  web/config/station.ini       station name / receivers (kept if it exists)
  web/lab/lab-config.js        Lab Overview satellites
  scripts/video24config.ini    24-hour video loops

Only products whose folder goesproc actually writes are listed, so the site
never shows an entry that can never have images.

Example (single GOES-19 Pi, images in /home/pi/goes):
  make-site-config.py --data /home/pi/goes --goesproc /etc/goestools/goesproc-goesr.conf \\
      --sat goes19 --name "My Station" --location "Anytown, USA" \\
      --lat 39.0 --lon -77.0 --timezone America/New_York

Copyright 2026 Carl Reinemann (USRadioguy). GPL v3.
"""
import argparse
import configparser
import os
import re
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
TPL = os.path.join(ROOT, "templates", "vitality")

# Channels that goesproc can write for each region on the HRIT downlink
HRIT_CHANNELS = {
    "fd": ["ch02", "ch07", "ch08", "ch09", "ch13", "ch14", "ch15"],
    "m1": ["ch02", "ch07", "ch13"],
    "m2": ["ch02", "ch07", "ch13"],
}
HIMAWARI_CHANNELS = ["vs", "ir", "wv"]

SAT_INFO = {
    "goes19": dict(key="east", name="GOES-19", tab="GOES-19 east", lon="75.2° west",
                   region="the Americas and the Atlantic", suffix="19"),
    "goes18": dict(key="west", name="GOES-18", tab="GOES-18 west", lon="137.0° west",
                   region="the Pacific and western North America", suffix="18"),
}


VIDEO_PI = """; Raspberry Pi friendly: 1080 px wide, no frame blending (very slow on a Pi)
maxWidth = 1080
crf = 24
preset = veryfast
threads = 2
minFrames = 6
minSeconds = 8
smooth = no
allowSmooth = no
"""
VIDEO_WINDOWS = """maxWidth = 1500
crf = 22
minFrames = 6
minSeconds = 8
; smooth = yes blends frames for silkier loops, but takes far longer on most PCs
smooth = no
"""


# ------------------------------------------------------------------ goesproc
def goesproc_handlers(path):
    """Minimal TOML reader for goesproc handler tables (type/origin/regions/channels/directory)."""
    handlers, cur = [], None
    with open(path, encoding="utf-8") as f:
        for raw in f:
            line = raw.split("#", 1)[0].strip() if not raw.strip().startswith('"') else raw.strip()
            if line == "[[handler]]":
                cur = {}
                handlers.append(cur)
                continue
            if line.startswith("["):        # sub-tables ([handler.lut], [[handler.map]] ...)
                if cur is not None and line.startswith("[handler.lut"):
                    cur["lut"] = True
                continue
            m = re.match(r'^(\w+)\s*=\s*(.+)$', line)
            if cur is None or not m:
                continue
            k, v = m.group(1), m.group(2).strip()
            if v.startswith("["):
                cur[k] = [x.strip().strip('"').lower() for x in v.strip("[]").split(",") if x.strip()]
            else:
                cur[k] = v.strip('"')
    return handlers


def produced_dirs(handlers):
    """Every folder (relative to goesproc --out) that these handlers write to."""
    out = set()
    for h in handlers:
        d = h.get("directory", "")
        if not d:
            continue
        d = re.sub(r"\{time:[^}]*\}", "", d)                     # drop the dated sub-folder
        d = d.replace("./", "", 1).strip("/")
        origin = h.get("origin", "")
        if origin.startswith("himawari"):
            regions, chans = ["fd"], HIMAWARI_CHANNELS
        else:
            regions = h.get("regions") or ["fd", "m1", "m2"]
            chans = None
        for r in regions:
            cl = h.get("channels") or (chans if chans else HRIT_CHANNELS.get(r, []))
            if "{channel" in d and h.get("lut"):
                cl = ["fc"]                                       # false color writes one image
            for c in (cl if "{channel" in d else [None]):
                p = re.sub(r"\{region:short\|lower\}", r, d)
                if c is not None:
                    p = re.sub(r"\{channel:short\|lower\}", c, p)
                out.add(os.path.normpath(p).strip("/"))
    return out


# ------------------------------------------------------------------ ini helpers
def read_sections(path):
    """Keep sections in order with their raw text (comments and all)."""
    secs, cur, name = [], [], None
    with open(path, encoding="utf-8") as f:
        for line in f:
            m = re.match(r"^\[(.+)\]\s*$", line)
            if m:
                if name is not None or cur:
                    secs.append((name, "".join(cur)))
                name, cur = m.group(1), [line]
            else:
                cur.append(line)
    secs.append((name, "".join(cur)))
    return secs


def section_value(text, key):
    m = re.search(r"(?m)^\s*" + key + r"\s*=\s*(.+?)\s*$", text)
    return m.group(1).strip('"') if m else ""


def item_dir(text):
    """'path = {GOES19}/goes19/fd/fc/' -> ('GOES19', 'goes19/fd/fc')"""
    p = section_value(text, "path")
    m = re.match(r"^\{(\w+)\}/?(.*)$", p)
    return (m.group(1), m.group(2).strip("/")) if m else (None, None)


def filter_ini(tpl, dirs, rename_sat=None, keep_tokens=("GOES19", "GOES18")):
    """Keep only sections whose folder goesproc writes (plus the _category_ header)."""
    out, kept = [], []
    for name, text in read_sections(tpl):
        if name is None or name == "_category_":
            out.append(text)
            continue
        tok, sub = item_dir(text)
        if tok not in keep_tokens:
            continue
        if rename_sat:
            sub2 = re.sub(r"^goes19/", rename_sat + "/", sub)
            text = text.replace(sub, sub2, 1)
            sub = sub2
        if sub in dirs:
            # drop Carl's station notes
            text = "\n".join(l for l in text.split("\n") if not re.match(r"^\s*;.*(E:\\|MAGICK|Nov 2026|usradioguy-modernize|Retired)", l))
            out.append(text)
            kept.append((name, text, sub))
    return "".join(out), kept


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True, help="goesproc --out folder (images live under it)")
    ap.add_argument("--goesproc", action="append", required=True, help="goesproc config file (repeatable)")
    ap.add_argument("--sat", action="append", choices=["goes19", "goes18"], required=True,
                    help="satellite received with the matching --goesproc (same order)")
    ap.add_argument("--web", default=os.path.join(ROOT, "web"))
    ap.add_argument("--videos-config", default=os.path.join(HERE, "video24config.ini"))
    ap.add_argument("--name", default="My Ground Station")
    ap.add_argument("--location", default="")
    ap.add_argument("--lat", default="39.02")
    ap.add_argument("--lon", default="-76.98")
    ap.add_argument("--timezone", default="America/New_York")
    ap.add_argument("--state", default="MD", help="2-letter state for NWS products")
    ap.add_argument("--wxzone", default="MDZ013")
    ap.add_argument("--orig", default="LWXMD")
    ap.add_argument("--radar", default="NTHES", help="EMWIN radar code (RADxxxxx)")
    ap.add_argument("--city", default="")
    ap.add_argument("--theme", default="groundstation")
    ap.add_argument("--rx", action="append", default=[], metavar="SAT=HOST",
                    help="address of the Pi running goesrecv for SAT, e.g. goes19=192.168.1.20 "
                         "(default 127.0.0.1 = this computer)")
    ap.add_argument("--disks", default="", help='disks for the Ground Station page, e.g. "/" or "C:, E:"')
    ap.add_argument("--windows", action="store_true",
                    help="settings for a Windows (XAMPP) website instead of a Raspberry Pi")
    ap.add_argument("--ffmpeg", default="", help="full path to ffmpeg (Windows video loops)")
    ap.add_argument("--solar", default="", metavar="DIR",
                    help="folder of SDO/SUVI space weather images (e.g. from a GRB station); "
                         "turns on the Space Weather pages")
    ap.add_argument("--space-net", default="", metavar="DIR",
                    help="folder for space weather images downloaded from the internet when someone presses "
                         "the button on the Space Weather page (turns on the Space Weather pages)")
    ap.add_argument("--dcs", default="", metavar="DIR",
                    help="goesproc's DCS folder: turns on the Earth Lab DCS page ([dcs] in station.ini)")
    ap.add_argument("--composites", action="store_true",
                    help="list the composite maps made by goescomposite (composite/<sat>/<map>)")
    ap.add_argument("--fires", action="store_true",
                    help="list USRG_ActiveFires (NASA FIRMS fires drawn by scripts/active-fires.py)")
    a = ap.parse_args()
    if len(a.sat) != len(a.goesproc):
        sys.exit("--sat and --goesproc must be given the same number of times")

    # PHP on Windows accepts forward slashes, and they never need escaping in .ini files
    data = a.data.replace("\\", "/").rstrip("/")
    rx_hosts = {}
    for item in a.rx:
        k, _, v = item.partition("=")
        if k not in SAT_INFO or not v:
            sys.exit("--rx must look like goes19=192.168.1.20")
        rx_hosts[k] = v.strip()
    cfgdir = os.path.join(a.web, "config")
    os.makedirs(cfgdir, exist_ok=True)

    dirs, sats = set(), []
    for sat, gp in zip(a.sat, a.goesproc):
        dirs |= produced_dirs(goesproc_handlers(gp))
        sats.append(sat)
    if a.fires:
        # active-fires.py draws on the Night LUT (or infrared) full disk of each satellite
        for sat in sats:
            dirs.add(sat + "/fd/USRG_ActiveFires")
        if any(d.startswith("himawari9/") for d in dirs):
            dirs.add("himawari9/fd/USRG_ActiveFires")
    if a.composites:
        # goescomposite writes <data>/composite/<sat>/<map>/<date>/ (Dec 2026)
        for sat in sats:
            for m in ("geocolor", "ch13_enhanced", "ch09_enhanced"):
                dirs.add("composite/{}/{}".format(sat, m))
    # NWS/EMWIN/text come from whichever satellite is received (prefer GOES-19)
    nws_sat = "goes19" if "goes19" in sats else sats[0]

    # ---- abi.ini / meso.ini (Full disk + mesoscale imagery)
    abi_txt, abi_items = filter_ini(os.path.join(TPL, "abi.ini"), dirs)
    meso_txt, meso_items = filter_ini(os.path.join(TPL, "meso.ini"), dirs)
    nws_txt, _ = filter_ini(os.path.join(TPL, "nws.ini"), dirs, rename_sat=None if nws_sat == "goes19" else nws_sat)
    emwin_txt, emwin_items = filter_ini(os.path.join(TPL, "emwin.ini"), dirs, rename_sat=None if nws_sat == "goes19" else nws_sat)
    header = "; Written by scripts/make-site-config.py - re-run it after changing goesproc configs.\n"
    for fn, txt in (("abi.ini", abi_txt), ("meso.ini", meso_txt), ("nws.ini", nws_txt), ("emwin.ini", emwin_txt)):
        with open(os.path.join(cfgdir, fn), "w", encoding="utf-8") as f:
            f.write(header + txt)
    shutil.copy(os.path.join(TPL, "otheremwin.ini"), os.path.join(cfgdir, "otheremwin.ini"))

    # ---- solar.ini (Space Weather: SDO / SUVI images from a GRB station, if the user has them)
    solar_items, solar_dir = [], ""
    net_dir = a.space_net.replace("\\", "/").rstrip("/")
    if a.solar or net_dir:
        solar_dir = a.solar.replace("\\", "/").rstrip("/") if a.solar else net_dir
        names = []
        for root, _, files in os.walk(a.solar or "/nonexistent"):
            names += files
            if len(names) > 20000:
                break
        secs = re.split(r"(?m)^(?=\[)", open(os.path.join(TPL, "solar.ini"), encoding="utf-8").read())
        keep, found = [], []
        for sec in secs:
            m = re.match(r"\[([^\]]+)\]", sec)
            if not m or m.group(1) == "_category_":
                keep.append(sec); continue
            flt = section_value(sec, "filter")
            if a.solar and net_dir and names and flt and not any(flt in n for n in names):
                # not made by the GRB station: use the internet download instead
                sec = sec.replace("{SDO}", "{SWNET}")
                keep.append(sec); found.append(m.group(1))
                solar_items.append((m.group(1), sec, flt))
                continue
            if not names or not flt or any(flt in n for n in names):
                keep.append(sec); found.append(m.group(1))
                solar_items.append((m.group(1), sec, flt))
        with open(os.path.join(cfgdir, "solar.ini"), "w", encoding="utf-8") as f:
            f.write(header + "".join(keep))
        print("  Space weather: {} product(s) from {}{}".format(
            len(found), " + ".join(x for x in (a.solar, net_dir and "the internet (button on the page)") if x),
            "" if names or not a.solar else " (folder empty or not found yet - all listed)"))
    elif os.path.exists(os.path.join(cfgdir, "solar.ini")):
        os.remove(os.path.join(cfgdir, "solar.ini"))

    # ---- config.ini
    cats = ["abi = abi.ini"] + (["meso = meso.ini"] if meso_items else []) + ["nws = nws.ini", "emwin = emwin.ini"]
    if solar_dir:
        cats.append("solar = solar.ini")
    paths = "\n".join("{} = {}".format(t, data) for t in ("GOES19", "GOES18"))
    if solar_dir:
        paths += "\nSDO = " + solar_dir
    if net_dir:
        paths += "\nSWNET = " + net_dir
    city = a.city or (a.location.split(",")[0].upper() if a.location else "")
    # Weather roundup office: Alaska's roundup covers the whole state and comes
    # from Anchorage (AFC), whatever the local forecast office is.
    rwr_orig = "AFCAK" if a.state.upper() == "AK" else a.orig
    with open(os.path.join(cfgdir, "config.ini"), "w", encoding="utf-8") as f:
        f.write("""; Written by scripts/make-site-config.py
[general]
siteTitle = "{name}"
siteTheme = "{theme}"
emwinPath = {data}/{nws}/emwin
adminPath = {data}/{nws}/text
showSysInfo = true
debug = false
spaceWeatherAlerts = true
fastEmwin = true
showAdminInfo = true

[categories]
{cats}

[paths]
; goesproc writes GOES-19 and GOES-18 images under the same --out folder
{paths}

[location]
radarCode = {radar}
stateAbbr = {state}
wxZone = {wxzone}
orig = {orig}
rwrOrig = {rwr}
city = {city}
lat = {lat}
lon = {lon}
timezone = {tz}

[otheremwin]
ini = otheremwin.ini
allowUserLoader = true
maxUserFiles = 1000
{spacenet}""".format(spacenet=("\n[spaceweather]\n; downloaded only when someone presses the button on the Space Weather page\n"
                    "internet = true\nfolder = " + net_dir + "\n") if net_dir else "",
           name=a.name, theme=a.theme, data=data, nws=nws_sat, cats="\n".join(cats), paths=paths,
           radar=a.radar, state=a.state, wxzone=a.wxzone, orig=a.orig, city=city, rwr=rwr_orig,
           lat=a.lat, lon=a.lon, tz=a.timezone))

    # ---- station.ini (only if missing: it may hold the user's own settings/keys)
    st = os.path.join(cfgdir, "station.ini")
    if not os.path.exists(st):
        ex = open(os.path.join(cfgdir, "station.ini.example"), encoding="utf-8").read()
        ex = re.sub(r'(?m)^name\s*=.*$', 'name     = "{}"'.format(a.name.replace('"', "'")), ex, count=1)
        ex = re.sub(r'(?m)^location\s*=.*$', 'location = "{}"'.format(a.location.replace('"', "'")), ex, count=1)
        if a.disks:
            ex = re.sub(r'(?m)^disks\s*=.*$', 'disks = "{}"'.format(a.disks), ex, count=1)
        # one [receiver.*] section per satellite, replacing the example's
        rx = []
        for sat in sats:
            info = SAT_INFO[sat]
            # On a Pi the receiver is this computer; a Windows website needs the Pi's address
            host = rx_hosts.get(sat, "" if a.windows else "127.0.0.1")
            local = "true" if host in ("127.0.0.1", "localhost") else "false"
            rx.append('[receiver.{k}]\nlabel  = "{n} ({w}) HRIT 1694.1"\nsat    = "{n}"\nwhere  = "{W}"\n'
                      'host   = "{h}"\nlocal  = {l}\ngrafana    = ""\ndatasource = 0\nkey        = ""\n'.format(
                          k=info["key"], n=info["name"], w=info["key"].upper(), W=info["key"].title(), h=host, l=local))
        i = ex.find("[receiver.east]")
        if i >= 0:
            tail = ex[i:]
            j = tail.find(";[receiver.west]")
            keep_example = j >= 0 and "goes18" not in sats   # the example is a west receiver
            ex = ex[:i] + "\n".join(rx) + ("\n" + tail[j:] if keep_example else "")
        with open(st, "w", encoding="utf-8") as f:
            f.write(ex)

    # ---- [dcs] in station.ini: set the folder, keep everything else the user wrote
    if a.dcs and os.path.exists(st):
        txt = open(st, encoding="utf-8").read()
        center = "{},{}".format(a.lat, a.lon) if a.lat and a.lon else ""
        if re.search(r"(?m)^\[dcs\]", txt):
            sec = re.search(r"(?ms)^\[dcs\].*?(?=^\[|\Z)", txt)
            body = sec.group(0)
            if re.search(r"(?m)^dir\s*=", body):
                body = re.sub(r'(?m)^dir\s*=.*$', 'dir    = "{}"'.format(a.dcs), body, count=1)
            else:
                body = body.replace("[dcs]", '[dcs]\ndir    = "{}"'.format(a.dcs), 1)
            if center and re.search(r'(?m)^center\s*=\s*""', body):
                body = re.sub(r'(?m)^center\s*=.*$', 'center = "{}"'.format(center), body, count=1)
            txt = txt[:sec.start()] + body + txt[sec.end():]
        elif a.dcs:
            block = '[dcs]\ndir    = "{}"\nedit   = "lan"\ncenter = "{}"\n\n'.format(a.dcs, center)
            i = txt.find("[receiver.")
            i = txt.rfind("\n; ---", 0, i) + 1 if i > 0 and txt.rfind("\n; ---", 0, i) > 0 else (i if i >= 0 else len(txt))
            txt = txt[:i] + block + txt[i:]
        with open(st, "w", encoding="utf-8") as f:
            f.write(txt)

    # ---- lab-config.js
    def pick(items, sfx, wanted):
        ids = {n for n, _, _ in items}
        return [[i, label] for i, label in wanted if i in ids]
    lab = {}
    for sat in sats:
        info, s = SAT_INFO[sat], SAT_INFO[sat]["suffix"]
        prods = pick(abi_items, s, [("fdNIGHTLUT" + s, "Color"), ("fdGeoColor" + s, "GeoColor"), ("fdGeoFusion" + s, "GeoFusion"), ("fdFires" + s, "Fires"), ("fdCUSTOMLUT" + s, "Color"),
                                    ("fdch07e_" + s, "Shortwave IR"), ("fdch13_" + s, "Infrared"),
                                    ("fdch02_" + s, "Visible"), ("fdch09e_" + s, "Water vapor")])
        if prods:
            lab[info["key"]] = dict(name=info["name"], tab=info["tab"], lon=info["lon"], region=info["region"],
                                    rx=info["key"], products=prods)
    him = pick(abi_items, "18", [("fdhimgeo_18", "GeoColor"), ("fdhimfus_18", "GeoFusion"), ("fdhimfire_18", "Fires"), ("fdhimnight_18", "Night LUT"), ("fdhimfc_18", "Color"), ("fdhimir_18", "Infrared"), ("fdhimire_18", "IR enhanced"), ("fdhimvs_18", "Visible"), ("fdhimwve_18", "Water vapor")])
    if him:
        lab["himawari"] = dict(name="Himawari-9", tab="Himawari-9", lon="140.7° east",
                               region="East Asia, Australia and the western Pacific", rx="west",
                               inst="AHI instrument, relayed by GOES-18", products=him)
    import json
    with open(os.path.join(a.web, "lab", "lab-config.js"), "w", encoding="utf-8") as f:
        f.write("/*\n * lab-config.js - satellites and products on the Lab Overview page.\n"
                " * Written by scripts/make-site-config.py. Each product is [ id, label ] where\n"
                " * id is a section of config/abi.ini; rx is the receiver id in config/station.ini.\n */\n"
                "window.LAB_SATS = " + json.dumps(lab, indent=1, ensure_ascii=False) + ";\n"
                "// space weather from the internet: a download button on the Space Weather page\n"
                "window.LAB_SPACENET = " + ("true" if net_dir else "false") + ";\n")

    # ---- video24config.ini (one loop per videoPath, Raspberry Pi friendly)
    loops, seen = [], set()
    for name, text, sub in abi_items + meso_items + emwin_items:
        vp = section_value(text, "videoPath")
        if not vp or not vp.lower().endswith(".mp4"):
            continue
        vname = vp[:-4]
        if vname in seen:
            continue
        seen.add(vname)
        flt = section_value(text, "filter")
        loops.append("[{}]\nsub = {}\n{}".format(vname, sub, "filter = {}\n".format(flt) if flt else ""))
    for name, text, flt in solar_items:
        vp = section_value(text, "videoPath")
        if vp and vp.lower().endswith(".mp4") and vp[:-4] not in seen:
            seen.add(vp[:-4])
            folder = net_dir if "{SWNET}" in text else solar_dir
            if folder == net_dir and vp in ("SDO_193.mp4", "SDO_171.mp4"):
                continue   # NASA's own movie is downloaded by the Space page button instead
            loops.append("[{}]\npaths = {}\n{}".format(vp[:-4], folder, "filter = {}\n".format(flt) if flt else ""))
    with open(a.videos_config, "w", encoding="utf-8") as f:
        f.write("""; 24-hour video loops - written by scripts/make-site-config.py
; Used by create-24h-videos.py (Pi) or Create24HourVideos.ps1 (Windows).
[settings]
ffmpeg = ffmpeg
videoDir = {web}/videos
liveRoots = {data}
archiveRoots =
hours = 24
fps = 15
{tuning}
""".format(web=os.path.abspath(a.web).replace("\\", "/") if not a.windows else os.path.abspath(a.web),
           data=data if not a.windows else a.data.rstrip("\\/"),
           tuning=VIDEO_WINDOWS if a.windows else VIDEO_PI).replace(
               "ffmpeg = ffmpeg", "ffmpeg = " + (a.ffmpeg or ("ffmpeg.exe" if a.windows else "ffmpeg")))
               + "\n".join(loops))

    print("Site config written for: {}".format(", ".join(sats)))
    print("  Full disk entries: {}  Mesoscale: {}  EMWIN: {}  Video loops: {}".format(
        len(abi_items), len(meso_items), len(emwin_items), len(loops)))
    print("  Lab Overview: {}".format(", ".join(v["name"] for v in lab.values()) or "(none)"))


if __name__ == "__main__":
    main()
