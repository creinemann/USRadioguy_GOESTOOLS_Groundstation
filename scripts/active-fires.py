#!/usr/bin/env python3
"""active-fires.py - USRG_ActiveFires: NASA FIRMS active fires on the Night LUT full disk.

Twice a day (groundstation-fires.timer) this downloads the last 24 hours of
active fire detections from NASA FIRMS (VIIRS on NOAA-20 and NOAA-21, the
public "Global 24h" files: no FIRMS key needed) and draws them on the newest
Night LUT full disk of each satellite this station receives:

  GOES-19     goes19/fd/CUSTOMLUT_NIGHT   -> goes19/fd/USRG_ActiveFires/<date>/
  GOES-18     goes18/fd/CUSTOMLUT_NIGHT   -> goes18/fd/USRG_ActiveFires/<date>/
  Himawari-9  himawari9/fd/NIGHTLUT       -> himawari9/fd/USRG_ActiveFires/<date>/

If a station has no Night LUT images it uses the infrared full disk instead.
MODIS (Terra and Aqua) is not used: Terra observations end on 1 December 2026
and Aqua's soon after; NOAA-20 and NOAA-21 VIIRS replace them in FIRMS.

Needs internet access (install.sh asks before turning this on).

  python3 active-fires.py --data /home/pi/goes            # download + draw
  python3 active-fires.py --data DIR --csv FILE [...]     # draw from saved files (testing)

Copyright 2026 Carl Reinemann (USRadioguy). GPL v3.
Fire data: NASA FIRMS (LANCE), https://firms.modaps.eosdis.nasa.gov
"""
import argparse, csv, glob, io, math, os, re, sys, time, urllib.request
from datetime import datetime, timezone

try:
    from PIL import Image, ImageDraw, ImageFilter, ImageFont
except ImportError:
    sys.exit("active-fires: Python Imaging Library missing - run: sudo apt install python3-pil"
             "  (on old Raspberry Pi OS: python3 -m pip install --user 'pillow<10')")

FIRMS = "https://firms.modaps.eosdis.nasa.gov/data/active_fire/"
SOURCES = [("NOAA-20", FIRMS + "noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv"),
           ("NOAA-21", FIRMS + "noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_24h.csv")]

# Earth and geostationary orbit (GOES-R PUG): equator and pole radius, satellite height
REQ, RPOL, HSAT, ECC = 6378137.0, 6356752.31414, 42164160.0, 0.0818191910435

# sub-satellite longitude, scan angle per pixel for a reference width, folders, file prefix.
# Himawari: goestools places the relayed 2200-pixel full disk as if from 139.95 E
# (measured against its own map lines; the satellite itself is at 140.7 E).
SATS = [
    dict(key="goes19", name="GOES-19", lon=-75.2, res=0.303688 / 5424, ref=5424,
         base=["goes19/fd/CUSTOMLUT_NIGHT", "goes19/fd/ch13NOMAP", "goes19/fd/ch13"], prefix="goes19",
         receives="goes19/fd/ch02"),
    dict(key="goes18", name="GOES-18", lon=-137.0, res=0.303688 / 5424, ref=5424,
         base=["goes18/fd/CUSTOMLUT_NIGHT", "goes18/fd/ch13NOMAP", "goes18/fd/ch13"], prefix="GOES18",
         receives="goes18/fd/ch02"),
    dict(key="himawari9", name="Himawari-9", lon=139.95, res=1.4000e-4, ref=2200,
         base=["himawari9/fd/NIGHTLUT", "himawari9/fd/ir", "himawari9/fd|_IR_"], prefix="Himawari9"),
]
OUT = "fd/USRG_ActiveFires"
STAMP = re.compile(r"(\d{8}T\d{6}Z)")


def log(*a):
    print("active-fires:", *a, flush=True)


# ------------------------------------------------------------------ fire data
def download(cache):
    """Fetch both 24-hour files. Keeps the last good copy if a download fails."""
    os.makedirs(cache, exist_ok=True)
    got = []
    for sat, url in SOURCES:
        dst = os.path.join(cache, os.path.basename(url))
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "USRadioguy-GroundStation/2026 (+https://usradioguy.com)"})
            with urllib.request.urlopen(req, timeout=120) as r:
                data = r.read()
            if not data.startswith(b"latitude"):
                raise ValueError("not a FIRMS CSV")
            with open(dst + ".part", "wb") as f:
                f.write(data)
            os.replace(dst + ".part", dst)
            log("downloaded", sat, "{:,} bytes".format(len(data)))
        except Exception as e:
            log("could not download", sat, "-", e, "(using the last copy)" if os.path.exists(dst) else "")
        if os.path.exists(dst) and time.time() - os.path.getmtime(dst) < 2 * 86400:
            got.append(dst)
    return got


def read_fires(files):
    """[(lat, lon, frp)] from FIRMS VIIRS CSVs, low-confidence detections left out."""
    fires = []
    for fn in files:
        with open(fn, newline="", encoding="utf-8", errors="replace") as f:
            for row in csv.DictReader(f):
                if row.get("confidence", "n").strip().lower() in ("l", "low"):
                    continue
                try:
                    fires.append((float(row["latitude"]), float(row["longitude"]), float(row.get("frp") or 0)))
                except (KeyError, ValueError):
                    pass
    return fires


# ------------------------------------------------------------------ projection
def project(lat, lon, lon0, res, w, h):
    """Latitude/longitude -> pixel in a geostationary full disk, or None if out of view."""
    la, dl = math.radians(lat), math.radians(lon - lon0)
    pc = math.atan((RPOL * RPOL) / (REQ * REQ) * math.tan(la))
    rc = RPOL / math.sqrt(1 - ECC * ECC * math.cos(pc) ** 2)
    sx = HSAT - rc * math.cos(pc) * math.cos(dl)
    sy = -rc * math.cos(pc) * math.sin(dl)
    sz = rc * math.sin(pc)
    if HSAT * (HSAT - sx) < sy * sy + (REQ * REQ) / (RPOL * RPOL) * sz * sz:
        return None                                   # on the far side of the Earth
    x = math.asin(-sy / math.sqrt(sx * sx + sy * sy + sz * sz))
    y = math.atan(sz / sx)
    return (w / 2 + x / res - 0.5, h / 2 - y / res - 0.5)


# ------------------------------------------------------------------ images
def newest_base(data, sat, max_age_h):
    """Newest image of the first base product that has one recent enough.
    Infrared is only a stand-in on a station that receives the satellite itself
    (GOES-19 relays GOES-18 infrared; that relay is not used)."""
    for i, rel in enumerate(sat["base"]):
        if i and sat.get("receives") and not os.path.isdir(os.path.join(data, sat["receives"])):
            break
        rel, _, must = rel.partition("|")        # "folder|_IR_": only files with _IR_ in the name
        files = glob.glob(os.path.join(data, rel, "*", "*.jpg")) + glob.glob(os.path.join(data, rel, "*.jpg"))
        files = [f for f in files if STAMP.search(os.path.basename(f)) and must in os.path.basename(f)]
        if not files:
            continue
        f = max(files, key=lambda p: STAMP.search(os.path.basename(p)).group(1))
        if time.time() - os.path.getmtime(f) <= max_age_h * 3600:
            return f
    return None


def font(size):
    for p in ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "C:/Windows/Fonts/arial.ttf"):
        try:
            return ImageFont.truetype(p, size)
        except OSError:
            pass
    return ImageFont.load_default()


def draw(base, sat, fires, updated, out_root):
    im = Image.open(base).convert("RGB")
    w, h = im.size
    res = sat["res"] * sat["ref"] / w                 # same disk at any image size
    s = max(w / 5424, 0.55)                           # dot size: same look on 2200 px Himawari
    # one dot per pixel: keep the strongest fire
    lon0, best = sat["lon"], {}
    cosmax = math.cos(math.radians(81))
    for lat, lon, frp in fires:
        if math.cos(math.radians(lat)) * math.cos(math.radians(lon - lon0)) < cosmax:
            continue                                  # far outside this satellite's view
        p = project(lat, lon, lon0, res, w, h)
        if p:
            k = (int(p[0]), int(p[1]))
            if frp >= best.get(k, (-1,))[0]:
                best[k] = (frp, p)
    glow, core, hot = (Image.new("L", (w, h), 0) for _ in range(3))
    gd, cd, hd = ImageDraw.Draw(glow), ImageDraw.Draw(core), ImageDraw.Draw(hot)
    for frp, (x, y) in best.values():
        big = frp >= 50                               # fire radiative power, MW
        r = (4.5 if big else 3.0) * s
        gd.ellipse([x - 3 * r, y - 3 * r, x + 3 * r, y + 3 * r], fill=170 if big else 110)
        cd.ellipse([x - r, y - r, x + r, y + r], fill=255)
        if big:
            hd.ellipse([x - .55 * r, y - .55 * r, x + .55 * r, y + .55 * r], fill=255)
    im.paste((200, 40, 10), mask=glow.filter(ImageFilter.GaussianBlur(5 * s)))
    im.paste((255, 120, 20), mask=core.filter(ImageFilter.GaussianBlur(max(0.8 * s, 0.6))))
    im.paste((255, 235, 140), mask=hot.filter(ImageFilter.GaussianBlur(max(0.8 * s, 0.6))))
    del glow, core, hot
    # caption, bottom left (outside the disk)
    d = ImageDraw.Draw(im)
    f1, f2 = font(max(int(70 * w / 5424), 16)), font(max(int(50 * w / 5424), 12))
    x0, y0 = int(90 * w / 5424), h - int(270 * w / 5424)
    dot = int(44 * w / 5424)
    # dark band behind the caption, so it reads on any background (white space in Himawari infrared)
    line2 = "NASA FIRMS: NOAA-20 and NOAA-21 VIIRS, updated " + updated
    tw = max(d.textlength("Active fires, last 24 hours", font=f1) if hasattr(d, "textlength") else f1.getsize("Active fires, last 24 hours")[0],
             d.textlength(line2, font=f2) if hasattr(d, "textlength") else f2.getsize(line2)[0])
    pad = int(30 * w / 5424) + 4
    band = Image.new("L", im.size, 0)
    ImageDraw.Draw(band).rectangle([x0 - pad, y0 - pad, x0 + int(70 * w / 5424) + tw + pad,
                                    y0 + int(95 * w / 5424) + int(60 * w / 5424) + pad], fill=170)
    im.paste((0, 0, 0), mask=band)
    del band
    d = ImageDraw.Draw(im)
    d.ellipse([x0, y0 + dot // 3, x0 + dot, y0 + dot // 3 + dot], fill=(255, 120, 20))
    d.text((x0 + int(70 * w / 5424), y0), "Active fires, last 24 hours", font=f1, fill=(255, 255, 255))
    d.text((x0 + int(70 * w / 5424), y0 + int(95 * w / 5424)), line2, font=f2, fill=(215, 215, 215))
    stamp = STAMP.search(os.path.basename(base)).group(1)
    day = "{}-{}-{}".format(stamp[:4], stamp[4:6], stamp[6:8])
    out_dir = os.path.join(out_root, sat["key"], OUT, day)
    os.makedirs(out_dir, exist_ok=True)
    dst = os.path.join(out_dir, "{}_FD_USRG_ActiveFires_{}.jpg".format(sat["prefix"], stamp))
    im.save(dst + ".part.jpg", quality=88)
    os.replace(dst + ".part.jpg", dst)
    return dst, len(best)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True, help="goesproc output folder (the one with goes19/, goes18/, himawari9/)")
    ap.add_argument("--out", help="where to write USRG_ActiveFires (default: same as --data)")
    ap.add_argument("--cache", help="where to keep the downloaded FIRMS files (default: ~/.cache/usradioguy-fires)")
    ap.add_argument("--csv", nargs="*", help="use these FIRMS CSV files, no download")
    ap.add_argument("--max-age", type=float, default=6, help="newest Night LUT image must be this many hours old or less")
    a = ap.parse_args()
    out = a.out or a.data
    # kept out of the imagery folder, so a sync to another computer doesn't copy them
    files = a.csv if a.csv else download(a.cache or os.path.expanduser("~/.cache/usradioguy-fires"))
    if not files:
        log("no fire data (no internet?) - nothing drawn")
        return 1
    fires = read_fires(files)
    newest = max(os.path.getmtime(f) for f in files)
    updated = datetime.fromtimestamp(newest, timezone.utc).strftime("%d %b %Y %H:%M UTC")
    log("{:,} fire detections".format(len(fires)))
    made = 0
    for sat in SATS:
        base = newest_base(a.data, sat, a.max_age)
        if not base:
            continue
        dst, n = draw(base, sat, fires, updated, out)
        made += 1
        log("{}: {:,} fire spots on {} -> {}".format(sat["name"], n, os.path.basename(base), dst))
    if not made:
        log("no recent Night LUT or infrared full disk found under", a.data)
    return 0


if __name__ == "__main__":
    sys.exit(main())
