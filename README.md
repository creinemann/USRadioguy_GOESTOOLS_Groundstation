# USRadioguy GOESTOOLS Ground Station

A complete GOES weather-satellite ground station for the **Raspberry Pi**:
receive the HRIT downlink (1694.1 MHz) from **GOES-19** (East) or
**GOES-18** (West, which also relays **Himawari-9**), decode it with
goestools, and browse the imagery from any phone, tablet or computer on
your network.

This is the setup that runs the [USRadioguy](https://usradioguy.com)
station in Horicon, Wisconsin, packaged so anyone can install it with
**one script**.
## 📖 How to install: start here
**New to this? Follow the step-by-step guide on USRadioguy.com:
[Installing USRadioguy goestools on a Raspberry Pi](https://usradioguy.com/goestools/).**
It walks you through everything, from flashing the SD card to seeing your
first image.

Quick version:
1. Flash a minimum of **32 GB+** microSD card with
   [Raspberry Pi Imager](https://www.raspberrypi.com/software/). Choose
   **Raspberry Pi OS (other) → Raspberry Pi OS Lite (64-bit)**.
2. In Imager's settings, set a hostname, username and password, and Wi-Fi
   if needed, and **enable SSH**. The Pi runs headless: no monitor or
   keyboard.
3. Boot the Pi, log in with PuTTY/SSH, and run
   `sudo apt update && sudo apt full-upgrade -y && sudo reboot`.
4. Run the [Install](#install) commands below, answer the questions,
   then `sudo reboot`.
5. Open `http://<your-pi-ip>/` or `/lab/` in any browser on your network.

> NOTE: AI (Claude) was used to help test, streamline and compact code.

## ☕ Help keep USRadioguy on the air
Everything here is **free**: the software, the install script, the color
tables, the Himawari additions and the guides. Keeping it running isn't
free, though. It takes web servers and hosting, domain fees, the
ground-station hardware, and many hours testing every new Raspberry Pi OS
release and goestools update, so your install just works.

**If this project has helped you get on the air, I could really use your
help.** Even the price of a cup of coffee makes a real difference and
keeps the updates coming.

### [☕ Support USRadioguy on Ko-fi](https://ko-fi.com/usradioguy)

*Thank you. Every bit of support goes straight back into the station and
the software. — Carl*

## What you get
![The Lab view: latest GOES-19 full disk, a 24-hour timeline and loop playback](docs/images/lab-view.jpg)
*The Lab view (`/lab/`). More in [Screenshots](#screenshots).*

- **goestools, USRadioguy edition**
  ([creinemann/goestools](https://github.com/creinemann/goestools)),
  built from source. It adds:
  - **USRG_GeoColor**: natural Earth colors for GOES-19, GOES-18 and
    Himawari-9 full disks. A filter using assigned color gradients comes from NASA's Blue Marble for the
    time of year (monthly), HRIT clouds and brightness are live, and colors change with
    the seasons automatically. GOESTools combines Bands 02,07,13's specific grayscale channels to paint the image.
  - **USRG_GeoFusion**: GeoColor with the enhanced Channel 13 cold
    cloud tops laid on top at 75%, for GOES-19, GOES-18 and Himawari-9
  - the USRadioguy night color LUT
  - Himawari-9 color, enhanced infrared and enhanced water vapor
- **Vitality GOES** website: full disk and mesoscale imagery, NWS and
  EMWIN products, local weather, space weather.
- **Lab view** (`/lab/`): a modern front end with satellite tabs, a
  timeline, loop playback, receiver status and its own **Local
  settings** page (the same location profiles as the classic site).
- **Your own EMWIN bulletins:** each viewer picks the bulletins they
  want: their NWS office's warnings and forecasts, Great Lakes and
  marine forecasts, and tsunami and tropical-cyclone messages by region
  from the NWS EMWIN catalog.
- **Space weather from the internet** (optional): the Sun from NASA SDO
  and GOES-18 SUVI, aurora and solar wind forecasts from NOAA SWPC, and
  NASA's 24-hour SDO movies, downloaded only when you press a button.
- **Active fires from the internet** (optional): NASA FIRMS fire
  detections from the last 24 hours, drawn twice a day on the Night LUT
  full disk of GOES-19, GOES-18 and Himawari-9 (USRG_ActiveFires).
- **GeoMosaic maps** (new): `goescomposite` stitches your satellite and the
  one it relays into one flat map every 10 minutes: GOES-18 + Himawari-9 on
  a GOES-18 station, GOES-19 + GOES-18 on a GOES-19 station. GeoColor (with
  night clouds and city lights), enhanced IR and water vapor, with the same
  colors across the seam, and 24-hour loops, on their own **GeoMosaic**
  page in the Earth Lab.
- **Dish alignment** page in the Earth Lab: a big live signal-quality gauge
  (5 updates a second, straight from goesrecv), peak hold, rising/falling,
  an optional tone that rises with the signal, and a phone-friendly layout
  for use out at the dish.
- **GOES DCS** (optional): reports from river gauges, rain gauges and
  weather stations relayed through GOES. Choose platforms on the Earth
  Lab DCS page by area and by what they measure; see their latest
  readings and a 3-day trend.
- **Watson, the station watchdog** (optional, new; named after USRadioguy's
  dog Watson, who never misses anything either): checks the station every minute
  and messages your phone (ntfy) and/or email when goesrecv or goesproc
  stops, the signal is lost, the disk fills, images stop arriving or color
  images are skipped, and again when it's fixed. Gaps in the imagery are
  marked *upstream* (NOAA didn't send them) or *this station*. A small PC
  script catches a Pi that is switched off or frozen.
- **Ground Station HUD:** live goesrecv signal quality (Viterbi errors,
  packets per second, gain, frequency) plus the Pi's CPU, temperature,
  memory and disk.
- **24-hour video loops** of every product, rebuilt automatically.
- **Nightly cleanup**, so the SD card never fills up.
- **Themes:** Living Earth, Ground Station, Apollo Panel, Starship Ops,
  NWS Amber and more.
- **Credits page** on both the classic site and the Earth Lab: the
  open source projects, satellites, data sources, hardware and beta testers
  behind the station. Testers are listed in `web/credits.ini`.

## Screenshots
All taken at the USRadioguy station in Horicon, Wisconsin.

### Lab view (`/lab/`)
| | |
|---|---|
| ![Lab overview: the latest full disk image with a timeline and loop playback](docs/images/lab-view.jpg) | ![Lab imagery: every product with a 24-hour loop](docs/images/lab-imagery.jpg) |
| **Overview:** the latest image from each satellite, a timeline and loop playback | **Imagery:** every product your station receives, each with a 24-hour loop |
| ![Lab EMWIN: NWS radar and weather graphics received from the satellite](docs/images/lab-emwin.jpg) | ![Lab receivers: live signal quality and Pi health for each receiver](docs/images/lab-receivers.jpg) |
| **EMWIN:** NWS radar mosaics, charts and bulletins straight from the satellite | **Receivers:** live signal quality and Pi health for each receiver |

### Space weather (`/lab/` → Space weather)
![Lab space weather: SDO, SUVI composites, aurora forecast and solar wind, with the Download the latest images button](docs/images/lab-space-weather.jpg)
*SDO 193 and 171, GOES-18 SUVI and its color composites, the aurora
forecast and the solar wind, with the **Download the latest images**
button for stations without a GRB receiver.*

### USRG_GeoColor
![USRadioguy LUT (top) and USRG_GeoColor (bottom) for GOES-19, GOES-18 and Himawari-9](docs/images/usrg-geocolor.jpg)
*Top: the USRadioguy color LUT. Bottom: USRG_GeoColor, with natural
land colors for late November. The clouds are the same live data.*

### USRG_GeoFusion
![USRG_GeoFusion: GeoColor with the colored cold cloud tops, GOES-19, GOES-18 and Himawari-9](docs/images/usrg-geofusion.jpg)
*GeoColor with the enhanced Channel 13 colors on top: grey parts of the enhancement are left out, so only the cold cloud tops are colored.*

### USRG_ActiveFires
![USRG_ActiveFires: NASA FIRMS active fires from the last 24 hours on the GOES-19 full disk](docs/images/usrg-activefires.jpg)
*NASA FIRMS fire detections (VIIRS on NOAA-20 and NOAA-21) from the last 24 hours, drawn on the GOES-19 full disk. The brighter spots are the strongest fires.*

### GeoMosaic maps
![Earth Lab GeoMosaic page: the latest GOES-19 + GOES-18 GeoColor map with the timeline and loop](docs/images/lab-geomosaic.jpg)
*The Earth Lab's GeoMosaic page.*

![GeoMosaic maps: GOES-19 + GOES-18 GeoColor, GOES-18 + Himawari-9 GeoColor, enhanced IR and water vapor](docs/images/composite-maps.jpg)
*Made on the Pi by goescomposite at 12:00 UTC (6 am in Wisconsin). Top: GeoColor from a GOES-19 station (with the GOES-18 that GOES-19 relays) and from a GOES-18 station (with Himawari-9), with IR clouds and city lights on the night side. Bottom: enhanced IR and water vapor from the GOES-18 station, the same colors on both sides of the seam.*

### Dish alignment
<img src="docs/images/dish-alignment.jpg" alt="Dish alignment page in the Earth Lab, locked at 94% signal quality on the GOES-19 Pi" width="300">

*The Earth Lab's Dish alignment page on a phone: live signal quality from goesrecv five times a second, with the gold peak-hold marker. Turn the dish slowly; when the number falls after the peak, ease back to the marker. Tap Tone on to hear the signal instead of watching it.*

### GOES DCS
<img src="docs/images/dcs-watching.jpg" alt="Earth Lab DCS page: chosen river gauges and weather stations on an OpenStreetMap map, with their latest readings" width="720">

*DCS → Watching: the platforms you chose on the map (teal = heard by your station) and each one's latest readings.*

<img src="docs/images/dcs-platform.jpg" alt="DCS platform details for Lake Winnebago at Stockbridge: location map, 3/7/30-day trends and the raw reports" width="720">

*One platform's page: where it is, 3, 7 or 30-day trends of every sensor, and the raw reports.*

### Ground Station HUD
![Ground Station HUD: signal lock, decoder gauges, Viterbi and packet-rate history, event log and Pi health](docs/images/ground-station-hud.jpg)
*Live signal lock, decoder stats, Viterbi and packet-rate history, an
event log, and the receiver Pi's CPU, temperature, memory and disk.*

### Themes
Choose a theme under **Settings → Web App Theme** in the classic view.

| | |
|---|---|
| ![Apollo Panel theme showing EMWIN graphics](docs/images/theme-apollo-emwin.jpg) | ![Starship Ops Console theme showing mesoscale imagery](docs/images/theme-starshipops-mesoscale.jpg) |
| **Apollo Panel (1969):** gray panel plates, green readouts and lit annunciator buttons | **Starship Ops Console:** elbow frames and pill buttons, inspired by sci-fi starship consoles |
| ![Ground Station HUD theme showing current weather and the 7-day forecast](docs/images/theme-groundstation-weather.jpg) | ![USRadioguy theme showing full disk imagery, the night LUT and Himawari-9 water vapor](docs/images/theme-usradioguy-fulldisk.jpg) |
| **Ground Station HUD:** cyan holographic mission display, shown on the Current Weather page | **USRadioguy:** the station's house style, shown with full disk, the USRadioguy LUT and Himawari-9 water vapor |
| ![Starship Ops Console theme showing current weather and the 7-day forecast](docs/images/theme-starshipops-weather.jpg) | ![Living Earth theme: the latest GeoColor full disk circled by the site's pages, over a soft forest background](docs/images/theme-living-earth.jpg) |
| **Current Weather:** local conditions, radar and forecast from the NWS data your dish receives (Starship Ops) | **Living Earth (new):** forest, moss and sand over a soft woodland background. Its **Earth** home page puts your latest GeoColor full disk in the middle, with every page of the site on a slowly turning ring around it |

## What you need
| | |
|---|---|
| Computer | **Raspberry Pi 4 or 5** (2 GB+), current Raspberry Pi OS (64-bit). A Pi 3 runs the website, but video loops are turned off by default. |
| Storage | 32 GB+ microSD card (64 GB recommended); a USB SSD is better (about 3 GB/day of imagery, 3 days kept by default) |
| Radio | RTL-SDR (v3/v4) or Airspy, plus a GOES LNA/filter (e.g. Nooelec SAWbird+ GOES) |
| Antenna | A 1.7 GHz grid or dish antenna aimed at your satellite |

## Install
On the Pi (logged in as your normal user, **not** root):

```bash
sudo apt install -y git
sudo git clone https://github.com/creinemann/USRadioguy_GOESTOOLS_Groundstation /opt/groundstation
sudo chown -R $USER: /opt/groundstation
cd /opt/groundstation
./install.sh
```

The installer asks a few questions: which satellite, SDR type and gain,
your station name and location, and the NWS codes for your local
forecast. Then it:
1. installs Apache, PHP, ffmpeg and the build tools;
2. builds and installs goestools to `/usr/local`, about 15–30 minutes;
3. writes `/etc/goestools/goesrecv.conf` and `goesproc-goesr.conf`;
4. generates the website config **for exactly the products your
   goesproc makes**;
5. sets up services: goesrecv, goesproc, video loops every 30 minutes,
   and a nightly cleanup.

When it finishes, run `sudo reboot` once. Then open **`http://<your-pi-address>/`** (or `/lab/`) in
any browser on your network.

> **Already running goestools from `/etc/rc.local` or in `screen`?**
> Remove those lines first. Two copies of goesrecv fight over the SDR,
> and the second one fails with `signal=ABRT`.

### Unattended install
Every question can be answered with an environment variable:
```bash
NONINTERACTIVE=1 SAT=goes18 SDR=rtlsdr GAIN=6 STATION="My Station" \
LOCATION="Anytown, USA" LAT=39.0 LON=-77.0 NWS_STATE=MD NWS_ZONE=MDZ013 \
NWS_ORIG=LWXMD RADAR=NTHES ./install.sh
```
Other options:
- `SHARE=yes` shares the imagery folder on your network, for a Windows
  website. Set the share password afterwards with
  `sudo smbpasswd -a $USER`.
- `SPACE_NET=yes` and `FIRES=yes` turn on space weather and active
  fires from the internet.
- `SKIP_GOESTOOLS=1` keeps an existing goestools.
- `OVERWRITE_CONF=yes` replaces existing `/etc/goestools` configs.

## After installing
| Task | How |
|---|---|
| Watch the receiver | `journalctl -u goesrecv -f`, or the **Ground Station** page |
| Tune gain / SDR | edit `/etc/goestools/goesrecv.conf`, then `sudo systemctl restart goesrecv` |
| Change station name, receivers, Grafana | edit `web/config/station.ini` |
| Change products | edit `/etc/goestools/goesproc-goesr.conf`, then re-run `./install.sh` (it rebuilds the site config) |
| Turn video loops on or off | `sudo systemctl enable --now groundstation-videos.timer` (or `disable --now`) |
| Days of imagery kept | `KEEP_DAYS` in `/etc/default/groundstation` |
| Update | `cd /opt/groundstation && git pull && ./install.sh` (see [Updating](#updating)) |

### Updating
Updates bring new features, fixes and the newest USRadioguy goestools.

**On the Pi** (log in with PuTTY), paste:
```sh
cd /opt/groundstation && git pull && ./install.sh
```
- Press **Enter** at each question. The defaults are your answers from
  last time.
- It rebuilds goestools (15–30 minutes), updates the website, and
  restarts everything. Imagery keeps coming in until the restart.
- **Your settings are kept:** station name, `station.ini`, and your
  goestools configs. When a config changes in an update, the new
  version is saved beside yours as `.new`.
- **Only the website changed?** Skip the rebuild:
  `cd /opt/groundstation && git pull && SKIP_GOESTOOLS=1 ./install.sh`
- **"Permission denied" from `git pull`?** Run
  `sudo chown -R $USER: /opt/groundstation` once, then try again. Use
  plain `git pull`, never `sudo git pull`.

**Turning on USRG_GeoColor on an earlier install:** the update keeps
your own `/etc/goestools/goesproc-goesr.conf` and saves the new one
beside it as `goesproc-goesr.conf.new`. If you never edited yours, switch
to the new one and refresh the website settings:
```sh
sudo cp /etc/goestools/goesproc-goesr.conf.new /etc/goestools/goesproc-goesr.conf
cd /opt/groundstation && SKIP_GOESTOOLS=1 ./install.sh
```
If you did edit it, copy the `[handler.geocolor]` lines from the `.new`
file into your own config instead.

**On a Windows website PC: -not a standard install!!** download the new ZIP (**Code → Download
ZIP**), extract it over `C:\USRadioguy-Groundstation`, and run
`install-windows.ps1` again as administrator. It remembers your answers.

**Running goestools without this package?** See
[Updating in the goestools guide](https://github.com/creinemann/goestools/blob/main/USRADIOGUY.md#updating).

### Choosing your EMWIN bulletins
Every station shows a short list of national bulletins (space weather,
radar outages, tropical outlooks, civil emergencies and so on). On top
of that, **each viewer picks their own**, saved in their own browser:
- **Earth Lab:** EMWIN → Bulletins → **Choose your bulletins**. Type
  your NWS office (for example MKX) to see every product that office
  has sent to your station, with the usual warnings and forecasts
  ticked; add Great Lakes and marine forecasts, tsunami and tropical
  bulletins by region, or search everything received.
- **Classic site:** the **Tsunami & Tropical Bulletins** card and
  **Load Additional Data** on the Other EMWIN page.

Choices made on one site show up on the other.

### Space weather from the internet (optional)
No GRB station? The installer asks *"Turn on space weather from the
internet?"*. Answer **yes** to get the Sun from NASA SDO and GOES-18
SUVI (UW-SSEC), plus NOAA SWPC aurora, solar wind (WSA-ENLIL) and
geospace forecasts. **This needs the Pi to be able to reach the
internet.**

Nothing downloads by itself. The Earth Lab's **Space** page gets a
**Download the latest images** button; pressing it fetches the newest
copy of each image (skipping any saved in the last 10 minutes) into
`spaceweather` in your imagery folder. Images build up a history each
time someone presses it, and files older than 3 days are removed.
The same button downloads NASA's own 24-hour SDO 193 and 171 movies
(at most once an hour), which become the SDO loops. When the download
finishes, press **Refresh the page** to see the new images and loops. If
you also have a GRB folder, its images are used and the internet fills
in the rest.

### Active fires from the internet (optional)
The installer asks *"Turn on active fires from the internet?"*. Answer
**yes** and, twice a day, the Pi downloads the last 24 hours of active
fire detections from [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov)
and draws them on your newest Night LUT full disk as **USRG_ActiveFires**: GOES-19, GOES-18, and
Himawari-9 on a GOES-18 station (the installer adds a Himawari-9 Night LUT
product for this). **This needs the Pi to be able to reach the internet.**
No FIRMS account or key is needed.

The fires come from VIIRS on NOAA-20 and NOAA-21. MODIS is not used:
NASA ends Terra observations on 1 December 2026, with Aqua to follow, and
NOAA-20 and NOAA-21 replace them in FIRMS. Detections FIRMS rates as low
confidence are left out.

It runs at 06:15 and 18:15 Pi time. Each Pi starts at a random moment
up to 30 minutes after that, so many stations don't all download from
NASA at once. The download itself takes only seconds. To run it by hand:
`sudo systemctl start groundstation-fires.service`.

Already running goestools without this installer? Add only the active
fires with:
```bash
git clone https://github.com/creinemann/USRadioguy_GOESTOOLS_Groundstation.git ~/groundstation
bash ~/groundstation/scripts/setup-fires-only.sh
```
It finds your imagery folder, sets up the twice-a-day download, and on a
GOES-18 station adds the Himawari-9 Night LUT to goesproc.

### GeoMosaic maps (optional)
The installer asks *"Make GeoMosaic maps?"* (yes by default, except on a
Pi 3). Every 10 minutes `goescomposite` (part of goestools) stitches the
newest images from your satellite and the one it relays into one flat
map, with the seams blended and one set of borders drawn on top:

| Your station | Satellites | Maps |
|---|---|---|
| GOES-18 | GOES-18 + Himawari-9 | GeoColor, enhanced IR (Channel 13), water vapor |
| GOES-19 | GOES-19 + GOES-18 | GeoColor, enhanced IR (Channel 13), water vapor (GOES-19 only) |

The relayed satellite comes in about once an hour, so a new map is made
each hour. On the GeoColor maps the night side gets the Channel 13 IR
clouds (GeoColor itself is nearly black at night) and city lights from
NASA's Black Marble where the sky is clear. On a GOES-19 station the relay is GOES-18's Channel 13 only:
the GOES-18 side of the GeoColor map is made from its IR clouds over Blue
Marble (the installer adds a goesproc handler that keeps the relayed
GOES-18 images). The enhanced IR and water vapor maps use your own
satellite's colors on both sides of the seam.

The maps have their own **GeoMosaic** page in the Earth Lab (GeoColor,
enhanced IR and water vapor buttons, a timeline and the loop) and are
also on the Imagery page, each with a 24-hour loop if loops are
on (about 24 frames a day, so the loops play slowly and need about 6 hours
of maps before they first appear), in
`<your imagery folder>/composite/<satellite>/`. They use about 300 MB a
day of disk space, cleaned up with the rest of your images. The recipe is
`/etc/goestools/goescomposite.conf` (map area, resolution, which maps).
To run it by hand:
`goescomposite --config /etc/goestools/goescomposite.conf --verbose`.

### GOES DCS: river gauges and weather stations (optional)
GOES HRIT also carries the **Data Collection System**: tens of thousands
of river gauges, rain gauges and weather, snow and soil stations sending
their readings through the satellite. The installer asks *"Turn on GOES
DCS platform reports?"*. Answer **yes** and:

* goesproc saves the platforms you choose (and only those: the whole
  stream is about 150 MB a day) to `<imagery folder>/goes19/dcs/`
  (or `goes18/dcs/`), one file a day, kept for 35 days (`keep_days`).
* The Pi downloads the NWS HADS platform list (locations and sensors)
  now and once a week. **This needs the Pi to reach the internet.**
* To start with, it keeps **river and rain platforms within 100 km** of
  your station. Change that on the Earth Lab **DCS → Choose platforms**
  page: a radius around a point or whole states, plus what they measure
  (river level, lake level, rain, air and water temperature, wind,
  humidity, pressure, snow, soil, solar, water quality). goesproc picks
  up the new choice by itself, with no restart.
* Changes can only be made from a browser on your own network; through
  a tunnel or proxy the page is read-only.
* **Add by address:** type any GOES platform address (8 characters) to
  keep it too, even outside your area or missing from the NWS list, with
  your own name and location for it if you know them.
* **DCS → Watching** shows your platforms on an OpenStreetMap map with
  each one's latest readings; tap one for its location, 3, 7 or 30-day
  charts of every sensor and the raw reports. Pages refresh every 2
  minutes.

**How reports are read.** Platforms use many formats. The page turns
these into named readings:

| Format | Example | How |
|---|---|---|
| Plain text (SHEF style) | `:HG 15 #15 4.31 4.30` | codes and values are in the message |
| Pseudo-binary B1–B4 | `B1D@O\|@O\|…` | 3-character values, sensor after sensor, in the order of the platform's NWS (HADS) sensor list |
| Pseudo-binary BST | `BST@RX@Lw@z@…` | values grouped by time, NWS sensors first in each group |
| Number lists and tables | `40.12 / 004 / 167 …` (RAWS), Corps of Engineers tables | one line per NWS sensor |
| USCRN climate stations | long report, no header | air temperature (average of three thermometers), humidity, surface temperature, wind, solar and wetness, matched against NCEI's published values; rain isn't shown |

Coded values assume two decimal places, as the NWS does; a few
platforms use another scale. "No reading" markers (-9.9, -99, -999…) and
impossible values are left out. About half of all DCS reports become
readings this way; the rest come from platforms that aren't in the NWS
list or use their own formats, and are shown raw.

Already running goestools without this installer? Add only DCS with
(LAT/LON = your station, for the first choice of platforms):
```bash
LAT=43.0 LON=-89.0 bash ~/groundstation/scripts/setup-dcs-only.sh
```
It rebuilds goestools if it is older than the DCS update (10-20 minutes
on a Pi 4), adds the handler to your running goesproc config and sets up
the weekly platform list. If your website runs on a PC that gets the
imagery by Syncthing, keep the `dcs` folder out of any nightly
move/archive job: it holds the platform list goesproc reads.

To pick platforms by hand instead:
```bash
python3 scripts/dcs-platforms.py --dir /path/to/goes19/dcs --update
python3 scripts/dcs-platforms.py --dir /path/to/goes19/dcs --states WI,MN --measure river,rain
```

### Watson, the station watchdog (optional)
🐕 Named after USRadioguy's dog Watson. Answer **yes** to *"Turn on Watson,
the station watchdog?"*. On a Pi set up without this installer, run
`bash scripts/setup-watson.sh` from the repository instead. Every minute he checks:

| Check | Alerts when |
|---|---|
| Programs | goesrecv or goesproc (and Apache, if the website is on the Pi) isn't running, or keeps restarting |
| Signal | no packets, or fewer than half good, for 5 minutes |
| Pi health | imagery drive over 85% full, memory over 90%, CPU over 80 °C, power supply under-voltage |
| Imagery | no new image for 30 minutes |
| Color skips (off for now) | goesproc skipped false color / GeoColor because band 2 and band 13 had different scan times. Off by default while NOAA fixes the band timing on the rebroadcast; turn on with `color_skips = yes` |
| Gaps | a full-disk single-channel product (ch02, ch13...; color products and mesoscale are left out, see `gap_ignore`) missed its usual cadence; marked *upstream* if the signal was locked the whole time (NOAA didn't send it) or *this station* if the signal was lost |

You get one message when a problem starts, one when it clears, a reminder
every 4 hours while it lasts, and, if you like, a daily report.

**Where messages go** (pick one or both during install):
- **Phone:** install the free **ntfy** app (Android / iPhone), tap **+**
  and subscribe to a topic name only you know, then give the installer the
  same name. Anyone who knows the name can read the messages, so make it
  hard to guess.
- **Email:** through Gmail with an *app password*, not your normal password.
  Make one at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords)
  (2-Step Verification must be on), name it e.g. "Ground station watchdog".
  Google shows it **once**, as 4 groups of 4 characters with spaces between
  (`abcd efgh ijkl mnop`). When the installer asks, type the 16 characters
  **without the spaces** and nothing else. To change it later:
  `python3 /opt/groundstation/scripts/watchdog.py --set-password`

Settings are in `/etc/groundstation/watchdog.ini` (readable only by you).
After a change:
```bash
sudo systemctl restart groundstation-watchdog
python3 /opt/groundstation/scripts/watchdog.py --test    # send a test message
python3 /opt/groundstation/scripts/watchdog.py --once    # show every check now
journalctl -u groundstation-watchdog -f                  # what it's doing
```
The watchdog also writes `watchdog.json` in the imagery folder.

**On the Windows PC** (optional): a Pi that's off or frozen can't send its
own alert, so `windows\watchdog\watchdog-pc.ps1` checks each Pi from the PC
every 5 minutes: the Pi answers on the network, its `watchdog.json` is
still arriving with the imagery (so Syncthing / the copy task is working
too), and the PC's own drives aren't full. Copy `watchdog-pc.ini.example` to
`watchdog-pc.ini`, fill it in, then in PowerShell as Administrator:
```powershell
cd C:\USRadioguy-Groundstation\windows\watchdog
powershell -ExecutionPolicy Bypass -File watchdog-pc.ps1 -Test      # test message
powershell -ExecutionPolicy Bypass -File watchdog-pc.ps1 -Once      # check now
powershell -ExecutionPolicy Bypass -File watchdog-pc.ps1 -Install   # every 5 minutes
```

### Space Weather pages (optional, for GRB stations)
GOES HRIT doesn't carry Sun imagery, but a **GRB** station does. If
you have a folder of SDO/SUVI images (yours, or one shared from a GRB
receiver), give its path when the installer asks *"Folder of SDO/SUVI
space weather images"*. That turns on the **Space Weather** page in the
classic site, the **Space** page and Sun picture in the Earth Lab, and
24-hour loops of SDO 193 and 171. Press Enter to skip it.

The pages find images by these parts of the file names (the names used
at the USRadioguy station): `SDO_193_`, `SDO_171_`, `SUVI195_`,
`SUVI284_`, `SUVI303_`, `SUVI093_`, `AURORA_`, `WSA_ENLIL_`,
`geospace_3_day_`. Only the products found in the folder are listed.
Different names? Edit `web/config/solar.ini` after installing.

Space weather **alerts** and EMWIN **space weather messages** come over
HRIT, so they work on every station, with or without this folder.

### Viewing from outside your home
By default the site is visible **only on your own network**. <mark>**Do not
port-forward**</mark> it to the internet. For remote access, install
[Tailscale](https://tailscale.com) on the Pi and on your phone or laptop.

### Keeping the Pi patched
A vulnerability scan of a freshly installed Pi will list Raspberry Pi
OS packages with updates waiting (sudo, apt, the kernel, firmware...).
Those come from the operating system image, not from this package. The
installer asks *"Install Raspberry Pi OS updates now, and security
updates automatically from now on?"*: answer **yes** (the default) and
it runs `apt full-upgrade` and turns on Debian's `unattended-upgrades`,
which installs security fixes every day (it never reboots by itself).
Still worth doing now and then, and after a big update:
`sudo apt update && sudo apt full-upgrade && sudo reboot`.

## Repository layout
```
install.sh                  Raspberry Pi installer
install-windows.ps1         Windows (XAMPP) website installer
goestools/                  goesrecv.conf and goesproc configs (GOES-19, GOES-18 + Himawari-9)
  snippets/                   handlers the installer adds to a kept goesproc config
web/                        the website (Vitality GOES + USRadioguy additions)
  config/station.ini.example  station name, receivers, optional Grafana keys
  lab/                        Lab view
  station_stats.php           receiver + system stats for the HUD and Lab view
  credits-data.js             the Credits page (classic site and Lab view)
  credits.ini                 contributors and beta testers on the Credits page
  dcs.php                     GOES DCS data and platform choice for the Lab view
scripts/
  make-site-config.py       writes the site config from your goesproc config
  create-24h-videos.py      24-hour video loops (Linux)
  cleanup-imagery.sh        deletes old imagery
  active-fires.py           USRG_ActiveFires: NASA FIRMS fires on the Night LUT full disk
  add-geofusion.py          adds USRG_GeoFusion to a kept goesproc config
  setup-fires-only.sh       adds USRG_ActiveFires to a Pi without this installer
  setup-dcs-only.sh         adds GOES DCS to a Pi without this installer
  dcs-platforms.py          GOES DCS: NWS platform list, and which platforms goesproc saves
  watchdog.py               Watson, the station watchdog: alerts by email and/or ntfy (settings: watchdog.ini.example)
  setup-watson.sh           adds Watson to a Pi without this installer
systemd/                    service and timer units (filled in by install.sh)
templates/vitality/         product catalog the site config is built from
windows/                    Windows scripts: video loops, cleanup, copy imagery from the Pis
  watchdog/                   PC-side watchdog: checks the Pis are up and their files still arrive
```

### Running the website on Windows
> **⚠️ Only recommended if your imagery resides on the PC.** The Windows
> website reads every image from a folder on the PC. It can't show images
> that live only on the Pi. If your imagery stays on the Pi, use the
> website the Pi already runs (`http://<pi-address>/`). The installer
> below can copy imagery from your Pis to the PC every 5 minutes. That
> uses about 10 GB of PC disk per satellite for 3 days.

Your receivers stay on Raspberry Pis, and the website runs on a Windows
PC with [XAMPP](https://www.apachefriends.org). There's a one-script
installer for this too:

1. On each receiver Pi, answer **yes** to *"Share the imagery folder on
   your network"* when you run `./install.sh`. That shares the imagery
   read-only as `\\<pi-address>\goes`.
2. On the PC, install XAMPP. Then download this repository
   (**Code → Download ZIP**) and extract it to a permanent folder, e.g.
   `C:\USRadioguy-Groundstation`.
3. Open **PowerShell as administrator** and run:
   ```powershell
   cd C:\USRadioguy-Groundstation
   powershell -ExecutionPolicy Bypass -File .\install-windows.ps1
   ```

The installer:
- checks for Python and ffmpeg, and offers to install them with winget;
- copies the website into XAMPP (backing up anything it replaces);
- asks the same questions as the Pi installer, plus your Pis' addresses;
- builds the website settings;
- turns on Apache as a Windows service;
- allows the site through the firewall (home networks only);
- creates scheduled tasks under **Task Scheduler → USRadioguy Ground
  Station**:
  - copy imagery from the Pis every 5 minutes;
  - 24-hour video loops every 30 minutes;
  - nightly cleanup.

The share password is stored encrypted, and only administrators can read
it. Live signal stats come straight from each Pi. Pi health (CPU,
temperature) on a Windows site needs optional Grafana keys in
`web\config\station.ini`.

Already copying imagery your own way? Answer **no** to the copy
question and point the installer at your imagery folder.

### Several receivers (like the USRadioguy station)
Run one receiver Pi per satellite and the website on one of them, or on
a separate computer:
- Add each Pi as a `[receiver.<id>]` section in `station.ini`, with its
  address.
- Optionally add a read-only Grafana key for each, to show that Pi's
  health and history.
- Generate the site config with one `--sat`/`--goesproc` pair per
  receiver.

## Credits and license
- **Vitality GOES:** © 2022-2025 Jamie Vital,
  [JVital2013/vitality-goes](https://github.com/JVital2013/vitality-goes)
- **goestools:** © Pieter Noordhuis and contributors,
  [pietern/goestools](https://github.com/pietern/goestools)
- **USRadioguy additions** (Lab view, HUD, themes, LUTs, Himawari
  support, Pi installer, Linux scripts): © 2023-2026 Carl Reinemann,
  [usradioguy.com](https://usradioguy.com)
- Fonts in `web/lab/fonts` and the themes are under the SIL Open Font
  License; see the `OFL-*.txt` files.
- SDO imagery courtesy of NASA/SDO. SUVI and space weather products
  courtesy of NOAA.
- Active fire data: NASA FIRMS (LANCE), from VIIRS on NOAA-20 and
  NOAA-21, [firms.modaps.eosdis.nasa.gov](https://firms.modaps.eosdis.nasa.gov).
- The full list, including the beta testers, is on the site's
  **Credits** page.

If you find this useful, please [support it on Ko-fi](https://ko-fi.com/usradioguy).

Licensed under the **GNU General Public License v3**; see [LICENSE](LICENSE).
