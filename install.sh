#!/bin/bash
# =====================================================================
#  USRadioguy GOESTOOLS Ground Station - Raspberry Pi installer
#
#  Turns a Raspberry Pi 4/5 (current Raspberry Pi OS, 64-bit) with an
#  RTL-SDR or Airspy into a GOES HRIT ground station:
#    goesrecv + goesproc  (USRadioguy goestools fork, built from source)
#    Vitality GOES website + Lab view + Ground Station HUD
#    24-hour video loops, nightly cleanup of old imagery
#  View it from any browser on your network at  http://<pi-address>/
#
#  Usage:
#    sudo git clone https://github.com/creinemann/USRadioguy_GOESTOOLS_Groundstation /opt/groundstation
#    sudo chown -R $USER: /opt/groundstation
#    cd /opt/groundstation && ./install.sh
#
#  Re-running is safe: it updates the code and keeps your settings
#  (web/config/station.ini, /etc/goestools/*.conf) unless you say otherwise.
#
#  Copyright 2026 Carl Reinemann (USRadioguy). GPL v3.
#  Built on goestools (Pieter Noordhuis) and Vitality GOES (Jamie Vital).
# =====================================================================
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GOESTOOLS_URL="https://github.com/creinemann/goestools"
SRC_DIR="/usr/local/src"
DATA_DEFAULT="/srv/goes"
# The account that owns the station (never root): the user running this
# script, or the sudo caller if the script itself was started with sudo.
if [ "$(id -u)" -ne 0 ]; then RUN_USER="$(id -un)"; else RUN_USER="${SUDO_USER:-}"; fi
[ -n "$RUN_USER" ] && [ "$RUN_USER" != root ] || RUN_USER=""
NONINTERACTIVE="${NONINTERACTIVE:-0}"
SKIP_GOESTOOLS="${SKIP_GOESTOOLS:-0}"
HAVE_SYSTEMD=0; [ -d /run/systemd/system ] && HAVE_SYSTEMD=1

say()  { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
ok()   { printf '    \033[32m✔\033[0m %s\n' "$*"; }
warn() { printf '    \033[33m!\033[0m %s\n' "$*"; }
die()  { printf '\n\033[31mERROR: %s\033[0m\n' "$*"; exit 1; }
ask()  { # ask VAR "question" "default"   (your answer from the last run is the default)
	local __v="$1" q="$2" def="${3:-}" a="" __p="PREV_$1"
	if [ -n "${!__v:-}" ]; then return; fi
	if [ -n "${!__p:-}" ]; then def="${!__p}"; fi
	if [ "$NONINTERACTIVE" = 1 ]; then printf -v "$__v" '%s' "$def"; return; fi
	read -r -p "    $q [${def}]: " a || true
	printf -v "$__v" '%s' "${a:-$def}"
}

[ -n "$RUN_USER" ] || die "Run as your normal user (it uses sudo when needed), not as root."
command -v sudo >/dev/null || die "sudo is required."
[ -f "$REPO/web/index.php" ] || die "Run install.sh from the repository folder."

# Over SSH, a dropped connection stops the installer partway (often during the long
# package downloads), leaving the station half set up. Offer to run it inside tmux,
# which keeps going on the Pi if the connection drops; reconnect with: tmux attach -t groundstation
if [ -n "${SSH_CONNECTION:-}" ] && [ -z "${TMUX:-}${STY:-}" ] && [ "$NONINTERACTIVE" != 1 ] && [ "${GS_NO_TMUX:-0}" != 1 ]; then
	printf '\n    You are connected over SSH. If the connection drops, the install stops partway.\n'
	read -r -p "    Run the install inside tmux so it keeps going if SSH drops? yes/no [yes]: " __t || true
	if [[ "${__t:-yes}" == y* ]]; then
		command -v tmux >/dev/null || { echo "    Installing tmux..."; sudo apt-get install -y -qq tmux >/dev/null; }
		if command -v tmux >/dev/null; then
			__args=""; [ $# -gt 0 ] && printf -v __args ' %q' "$@"
			echo "    Starting. If SSH drops, log back in and run:  tmux attach -t groundstation"
			sleep 2
			exec tmux new-session -A -s groundstation "cd $(printf '%q' "$REPO") && GS_NO_TMUX=1 ./install.sh${__args}; echo; read -r -p 'Install finished. Press Enter to close this window... ' _"
		fi
		warn "tmux could not be installed - continuing without it"
	fi
fi

# Everything shown on screen is also saved to install.log in this folder
LOG="$REPO/install.log"
{ echo; echo "===== install.sh started $(date '+%Y-%m-%d %H:%M:%S') by $RUN_USER ====="; } >>"$LOG" 2>/dev/null || LOG=""
if [ -n "$LOG" ]; then exec > >(tee -a "$LOG") 2>&1; fi

cat <<'BANNER'

   USRadioguy GOESTOOLS Ground Station installer
   ---------------------------------------------
   Receiver: goesrecv + goesproc (HRIT 1694.1 MHz)
   Website : Vitality GOES + Lab view, on this Pi's web server

BANNER
case "$(uname -m)" in aarch64|armv7l|x86_64) ;; *) warn "Untested CPU type $(uname -m)";; esac
if grep -qs "Raspberry Pi 3" /proc/device-tree/model 2>/dev/null; then
	warn "Raspberry Pi 3 detected: the website works, but video loops will be slow. Loops are turned OFF by default."
	PI3=1
else PI3=0; fi

# ------------------------------------------------------------------ questions
ANSWERS=/etc/default/groundstation-answers
if [ -f "$ANSWERS" ]; then
	while IFS='=' read -r __k __val; do
		[[ $__k =~ ^[A-Z_]+$ ]] && printf -v "PREV_$__k" '%s' "$__val"
	done < "$ANSWERS"
fi
say "A few questions (press Enter to accept the [default])"
[ -f "$ANSWERS" ] && echo "    (defaults are your answers from the last install)"
ask SAT        "Satellite this Pi receives: goes19 (East) or goes18 (West, includes Himawari-9)" "goes19"
case "$SAT" in goes19|goes18) ;; 19) SAT=goes19;; 18) SAT=goes18;; *) die "Satellite must be goes19 or goes18";; esac
ask SDR        "SDR type: rtlsdr or airspy" "rtlsdr"
case "$SDR" in rtlsdr|airspy) ;; *) die "SDR must be rtlsdr or airspy";; esac
ask GAIN       "SDR gain in dB (with an LNA/SAWbird ~5-10, no LNA ~30; tune later)" "$([ "$SDR" = airspy ] && echo 18 || echo 6)"
ask BIAS_TEE   "Power your LNA from the SDR (bias tee)? yes/no" "no"
ask STATION    "Station name (shown on the website)" "My Ground Station"
ask LOCATION   "Location text (e.g. Anytown, USA)" ""
ask LAT        "Latitude (decimal, north positive)" "39.02"
ask LON        "Longitude (decimal, east positive; USA is negative)" "-76.98"
ask TZ_NAME    "Time zone" "$(cat /etc/timezone 2>/dev/null || timedatectl show -p Timezone --value 2>/dev/null || echo America/New_York)"
ask NWS_STATE  "US state for NWS products (2 letters)" "MD"
ask NWS_ZONE   "NWS forecast zone (e.g. MDZ013, see weather.gov)" "${NWS_STATE}Z001"
ask NWS_ORIG   "NWS office code + state (e.g. LWXMD)" "LWX${NWS_STATE}"
# suggested radar region for the state (just the default answer: any region can be chosen)
case "$(echo "$NWS_STATE" | tr '[:lower:]' '[:upper:]')" in
	ME|NH|VT|MA|RI|CT|NY|NJ|PA|DE|MD|DC|VA|WV) __rdef=NTHES;;
	NC|SC|GA|FL)                               __rdef=STHES;;
	MI|OH|IN|IL|WI|KY)                         __rdef=GRTLK;;
	TX|OK|KS)                                  __rdef=STHPL;;
	MT|ID|WY)                                  __rdef=RCKNT;;
	CO|UT|AZ|NM)                               __rdef=RCKST;;
	MN|IA|MO|NE|ND|SD)                         __rdef=UMSVY;;
	AR|LA|MS|AL|TN)                            __rdef=SMSVY;;
	WA|OR)                                     __rdef=PACNW;;
	CA|NV)                                     __rdef=PACSW;;
	AK) __rdef=ALLAK;; HI) __rdef=ALLHI;; PR|VI) __rdef=ALLPR;; GU|MP|AS) __rdef=ALLGU;;
	*)  __rdef=ALLUS;;
esac
RADAR_CODES="NTHES STHES GRTLK STHPL RCKNT RCKST UMSVY SMSVY PACNW PACSW ALLAK ALLHI ALLGU ALLPR REFUS ALLUS"
if [ -z "${RADAR:-}" ] && [ "$NONINTERACTIVE" != 1 ]; then
	echo "    EMWIN radar regions: NTHES Northeast, STHES Southeast, GRTLK Great Lakes, STHPL Southern Plains,"
	echo "    RCKNT Northern Rockies, RCKST Southern Rockies, UMSVY Upper Mississippi, SMSVY Lower Mississippi,"
	echo "    PACNW Pacific Northwest, PACSW Pacific Southwest, ALLAK Alaska, ALLHI Hawaii, ALLGU Guam,"
	echo "    ALLPR Puerto Rico, REFUS / ALLUS whole US"
fi
ask RADAR      "EMWIN radar region (code from the list above)" "${PREV_RADAR:-$__rdef}"
RADAR="$(echo "$RADAR" | tr '[:lower:]' '[:upper:]')"; RADAR="${RADAR#RAD}"
case " $RADAR_CODES " in *" $RADAR "*) ;; *) warn "Unknown radar region '$RADAR' - using $__rdef"; RADAR=$__rdef;; esac
# a remembered answer that isn't a full path (e.g. a radar code typed one question late) is not offered again
[[ "${PREV_DATA:-}" =~ ^/[^[:space:]]*$ ]] || PREV_DATA=""
ask DATA       "Folder for received imagery" "$DATA_DEFAULT"
# the folder goes into the systemd services, which need a full path starting with / and no spaces
while [[ ! "$DATA" =~ ^/[^[:space:]]*$ ]]; do
	warn "'$DATA' is not a full folder path (it must start with / and have no spaces)"
	if [ "$NONINTERACTIVE" = 1 ]; then DATA="$DATA_DEFAULT"; break; fi
	read -r -p "    Folder for received imagery [$DATA_DEFAULT]: " __d || true
	DATA="${__d:-$DATA_DEFAULT}"
done
DATA="${DATA%/}"; [ -n "$DATA" ] || DATA="$DATA_DEFAULT"
ask KEEP_DAYS  "Days of imagery to keep" "3"
ask LOOPS      "Make 24-hour video loops? yes/no" "$([ $PI3 = 1 ] && echo no || echo yes)"
ask SHARE      "Share the imagery folder on your network, for a Windows PC website? yes/no" "no"
ask SOLAR      "Folder of SDO/SUVI space weather images, e.g. from a GRB station (Enter = none)" "${PREV_SOLAR:-none}"
[ "$SOLAR" = none ] && SOLAR=""
if [ -z "${SPACE_NET:-}" ] && [ "$NONINTERACTIVE" != 1 ]; then
	echo "    Space weather from the internet: the Sun (NASA SDO, GOES-18 SUVI), aurora and solar wind"
	echo "    forecasts (NOAA SWPC). This needs this Pi to be able to reach the internet. Nothing"
	echo "    downloads by itself: images are fetched only when someone presses the download button"
	echo "    on the Space Weather page."
fi
ask SPACE_NET  "Turn on space weather from the internet? yes/no" "no"
case "$SPACE_NET" in y|Y|yes|YES|Yes) SPACE_NET=yes;; *) SPACE_NET=no;; esac
if [ -z "${FIRES:-}" ] && [ "$NONINTERACTIVE" != 1 ]; then
	echo "    Active fires from the internet: twice a day this Pi downloads the last 24 hours of fire"
	echo "    detections from NASA FIRMS (VIIRS on NOAA-20 and NOAA-21) and draws them on your newest"
	echo "    Night LUT full disk (GOES-19, GOES-18 and Himawari-9) as USRG_ActiveFires."
	echo "    This needs this Pi to be able to reach the internet."
fi
ask FIRES      "Turn on active fires from the internet? yes/no" "no"
case "$FIRES" in y|Y|yes|YES|Yes) FIRES=yes;; *) FIRES=no;; esac
if [ -z "${COMPOSITES:-}" ] && [ "$NONINTERACTIVE" != 1 ]; then
	echo "    GeoMosaic maps: every 10 minutes goescomposite stitches your satellite and the one it"
	echo "    relays into one flat map (GOES-18 + Himawari-9, or GOES-19 + GOES-18): GeoColor,"
	echo "    Channel 13 enhanced IR and water vapor. Uses about 300 MB a day of disk space."
fi
ask COMPOSITES "Make GeoMosaic maps (satellites stitched into one map)? yes/no" "$([ $PI3 = 1 ] && echo no || echo yes)"
case "$COMPOSITES" in y|Y|yes|YES|Yes) COMPOSITES=yes;; *) COMPOSITES=no;; esac
if [ -z "${DCS:-}" ] && [ "$NONINTERACTIVE" != 1 ]; then
	echo "    GOES DCS: reports from river gauges, rain gauges and weather stations relayed through"
	echo "    GOES. goesproc saves the platforms you choose on the Earth Lab DCS page (by area and by"
	echo "    what they measure). The platform list is downloaded once a week (needs internet)."
fi
ask DCS        "Turn on GOES DCS platform reports? yes/no" "no"
case "$DCS" in y|Y|yes|YES|Yes) DCS=yes;; *) DCS=no;; esac
if [ -z "${WATCHDOG:-}" ] && [ "$NONINTERACTIVE" != 1 ]; then
	echo "    Watson, the station watchdog (named after USRadioguy's dog): checks the station every minute and sends you a message (phone and/or email)"
	echo "    when goesrecv/goesproc stop, the signal is lost, the disk fills up, images stop arriving"
	echo "    or color images are skipped - and again when it's fixed."
fi
ask WATCHDOG   "Turn on Watson, the station watchdog? yes/no" "no"
case "$WATCHDOG" in y|Y|yes|YES|Yes) WATCHDOG=yes;; *) WATCHDOG=no;; esac
if [ "$WATCHDOG" = yes ]; then
	if [ -z "${WD_NTFY:-}" ] && [ "$NONINTERACTIVE" != 1 ] && [ -z "${PREV_WD_NTFY:-}" ]; then
		echo "    Phone alerts use the free ntfy app: install it, tap +, subscribe to a topic name only"
		echo "    you know (e.g. $(echo "${STATION:-station}" | tr -cd '[:alnum:]' | tr '[:upper:]' '[:lower:]' | cut -c1-12)-$(head -c4 /dev/urandom | od -An -tx1 | tr -d ' \n'))."
	fi
	ask WD_NTFY  "ntfy topic for phone alerts (Enter = none)" "none"
	# ntfy topics are letters, numbers, - and _ only
	if [ "${WD_NTFY:-none}" != none ]; then
		__t="$(printf '%s' "$WD_NTFY" | tr ' ' '-' | tr -cd 'A-Za-z0-9_-' | cut -c1-64)"
		[ "$__t" != "$WD_NTFY" ] && warn "ntfy topics can't have spaces or symbols - using: $__t"
		WD_NTFY="${__t:-none}"
	fi
	ask WD_EMAIL "Email address for alerts (Enter = none; sends through Gmail with an app password)" "none"
fi
ask OS_UPDATES "Install Raspberry Pi OS updates now, and security updates automatically from now on? yes/no (recommended: yes)" "yes"
case "$OS_UPDATES" in n|N|no|NO|No) OS_UPDATES=no;; *) OS_UPDATES=yes;; esac
for __k in SAT SDR GAIN BIAS_TEE STATION LOCATION LAT LON TZ_NAME NWS_STATE NWS_ZONE NWS_ORIG RADAR DATA KEEP_DAYS LOOPS SHARE SOLAR SPACE_NET FIRES COMPOSITES DCS WATCHDOG WD_NTFY WD_EMAIL OS_UPDATES; do
	printf '%s=%s\n' "$__k" "${!__k}"
done | sudo tee "$ANSWERS" >/dev/null

# ------------------------------------------------------------------ packages
say "Installing packages (this can take a while)"
PKGS="git build-essential cmake pkg-config zlib1g-dev libopencv-dev libproj-dev librtlsdr-dev rtl-sdr \
      apache2 php libapache2-mod-php php-gd php-xml php-mbstring php-curl ffmpeg python3 fonts-dejavu-core rsync"
[ "$SDR" = airspy ] && PKGS="$PKGS libairspy-dev airspy"
[ "$FIRES" = yes ] && PKGS="$PKGS python3-pil"
sudo apt-get update -q || warn "apt update had errors - continuing with what is available"
if [ "$OS_UPDATES" = yes ]; then
	# operating system updates (security fixes for sudo, apt, the kernel, ...); keeps your own config files
	say "Installing Raspberry Pi OS updates"
	sudo DEBIAN_FRONTEND=noninteractive apt-get full-upgrade -y -q \
		-o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold \
		&& ok "operating system up to date" || warn "some OS updates failed - run: sudo apt update && sudo apt full-upgrade"
	PKGS="$PKGS unattended-upgrades"
fi
# shellcheck disable=SC2086
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q $PKGS
ok "packages installed"
if [ "$OS_UPDATES" = yes ]; then
	# Debian security updates install by themselves each day (no automatic reboots)
	printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' | sudo tee /etc/apt/apt.conf.d/20auto-upgrades >/dev/null
	sudo systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true
	ok "automatic security updates on (turn off: sudo dpkg-reconfigure unattended-upgrades)"
fi

if [ "$SDR" = rtlsdr ] && [ ! -f /etc/modprobe.d/blacklist-rtl-dvb.conf ]; then
	echo "blacklist dvb_usb_rtl28xxu" | sudo tee /etc/modprobe.d/blacklist-rtl-dvb.conf >/dev/null
	sudo modprobe -r dvb_usb_rtl28xxu 2>/dev/null || true
	ok "TV-tuner driver blacklisted so goesrecv can use the RTL-SDR"
fi

# ------------------------------------------------------------------ goestools
if [ "$SKIP_GOESTOOLS" = 1 ]; then
	warn "Skipping goestools build (SKIP_GOESTOOLS=1)"
else
	say "Building goestools (USRadioguy fork) - about 15-30 minutes on a Pi"
	sudo mkdir -p "$SRC_DIR" && sudo chown "$RUN_USER": "$SRC_DIR"
	if [ -d "$SRC_DIR/goestools/.git" ]; then
		git -C "$SRC_DIR/goestools" pull -q --ff-only
		git -C "$SRC_DIR/goestools" submodule update -q --init --recursive
	else
		git clone -q --recursive "$GOESTOOLS_URL" "$SRC_DIR/goestools"
	fi
	mkdir -p "$SRC_DIR/goestools/build"
	echo "    Building quietly - progress and any warnings go to $SRC_DIR/goestools-build.log"
	echo "    (watch it from a second PuTTY window with:  tail -f $SRC_DIR/goestools-build.log)"
	(cd "$SRC_DIR/goestools/build" \
	   && cmake .. -DCMAKE_INSTALL_PREFIX=/usr/local -DCMAKE_BUILD_TYPE=Release -Wno-dev -Wno-deprecated >"$SRC_DIR/goestools-build.log" 2>&1 \
	   && make -j"$(nproc)" >>"$SRC_DIR/goestools-build.log" 2>&1) \
	   || { tail -20 "$SRC_DIR/goestools-build.log"; die "goestools build failed - full log: $SRC_DIR/goestools-build.log"; }
	(cd "$SRC_DIR/goestools/build" && sudo make install >/dev/null)
	ok "$(/usr/local/bin/goesproc --version | head -1)"
fi

# ------------------------------------------------------------------ receiver config
say "Receiver configuration (/etc/goestools)"
sudo mkdir -p /etc/goestools
write_conf() { # src dest  (always world-readable: goesrecv/goesproc run as $RUN_USER)
	if [ -f "$2" ] && [ "${OVERWRITE_CONF:-no}" != yes ]; then
		sudo install -m 644 "$1" "$2.new"; warn "$2 exists - kept yours, new version saved as $2.new"
	else sudo install -m 644 "$1" "$2"; ok "$2"; fi
}
TMPC="$(mktemp)"
sed -e "s/^source = \"rtlsdr\"/source = \"$SDR\"/" "$REPO/goestools/goesrecv.conf" > "$TMPC"
if [ "$SDR" = airspy ]; then
	python3 - "$TMPC" "$GAIN" "$BIAS_TEE" <<'PY'
import sys,re
p,g,b=sys.argv[1:]; s=open(p).read()
s=re.sub(r'\[rtlsdr\]\n(?:[^\[]*?\n)(?=#\[airspy\])','',s,flags=re.S)
s=s.replace('#[airspy]\n#frequency = 1694100000\n#gain = 18\n#bias_tee = false','[airspy]\nfrequency = 1694100000\ngain = %s\nbias_tee = %s' % (g, 'true' if b.lower().startswith('y') else 'false'))
open(p,'w').write(s)
PY
else
	sed -i -e "0,/^gain = .*/s//gain = $GAIN/" -e "0,/^bias_tee = .*/s//bias_tee = $([[ $BIAS_TEE == y* ]] && echo true || echo false)/" "$TMPC"
fi
write_conf "$TMPC" /etc/goestools/goesrecv.conf; rm -f "$TMPC"
# A goesrecv.conf kept from an older setup may lack the publishers this station needs:
# 5004 feeds goesproc, 6001/6002 feed the website's SDR stats, 5005 the Receivers page's
# live spectrum (goesrecv only sends samples while that page is open). Add any that are missing.
__added=""
for __pub in "decoder.packet_publisher|tcp://0.0.0.0:5004|send_buffer = 1048576" \
             "demodulator.stats_publisher|tcp://0.0.0.0:6001|" \
             "decoder.stats_publisher|tcp://0.0.0.0:6002|" \
             "agc.sample_publisher|tcp://0.0.0.0:5005|send_buffer = 2097152"; do
	IFS='|' read -r __sec __bind __extra <<< "$__pub"
	if ! grep -qE "^\[${__sec//./\\.}\]" /etc/goestools/goesrecv.conf; then
		[ -z "$__added" ] && sudo cp -p /etc/goestools/goesrecv.conf /etc/goestools/goesrecv.conf.before-publishers
		printf '\n# Added by groundstation install.sh (needed by goesproc / the website)\n[%s]\nbind = "%s"\n%s\n' "$__sec" "$__bind" "$__extra" \
			| sudo tee -a /etc/goestools/goesrecv.conf >/dev/null
		__added="$__added $__sec"
	fi
done
if [ -n "$__added" ]; then ok "goesrecv.conf: added$__added (backup: goesrecv.conf.before-publishers)"; fi
# Satellite changed since the last install (e.g. a GOES-19 Pi turned into a GOES-18 Pi)?
# Then the kept goesproc config and station.ini describe the wrong satellite: replace them.
if [ -f /etc/goestools/goesproc-goesr.conf ] && ! grep -qE "^[[:space:]]*origin[[:space:]]*=[[:space:]]*\"$SAT\"" /etc/goestools/goesproc-goesr.conf; then
	__stamp="$(date +%Y%m%d-%H%M%S)"
	sudo cp -p /etc/goestools/goesproc-goesr.conf "/etc/goestools/goesproc-goesr.conf.before-$SAT-$__stamp"
	sudo install -m 644 "$REPO/goestools/goesproc-$SAT.conf" /etc/goestools/goesproc-goesr.conf
	ok "goesproc config switched to $SAT (old one: goesproc-goesr.conf.before-$SAT-$__stamp)"
	if [ -f "$REPO/web/config/station.ini" ]; then
		mv "$REPO/web/config/station.ini" "$REPO/web/config/station.ini.before-$SAT-$__stamp"
		warn "station.ini rebuilt for $SAT (old one kept as station.ini.before-$SAT-$__stamp; copy any Grafana keys back by hand)"
	fi
fi
write_conf "$REPO/goestools/goesproc-$SAT.conf" /etc/goestools/goesproc-goesr.conf
# Himawari-9 channels now go in their own folders, like GOES: himawari9/fd/<vs|ir|wv>/<date>/
# (older configs put all three in himawari9/fd/<date>/). Move a kept config over.
__himold='directory = "./himawari9/{region:short|lower}/{time:%Y-%m-%d}"'
if sudo grep -qF "$__himold" /etc/goestools/goesproc-goesr.conf; then
	sudo cp -p /etc/goestools/goesproc-goesr.conf /etc/goestools/goesproc-goesr.conf.before-himawari-folders
	sudo sed -i 's#"./himawari9/{region:short|lower}/{time:%Y-%m-%d}"#"./himawari9/{region:short|lower}/{channel:short|lower}/{time:%Y-%m-%d}"#' /etc/goestools/goesproc-goesr.conf
	ok "Himawari-9 channels now saved in fd/vs, fd/ir, fd/wv (backup: goesproc-goesr.conf.before-himawari-folders)"
fi
# USRG_GeoFusion (Nov 2026): add it next to USRG_GeoColor in a kept config
if sudo grep -q "USRG_GeoColor" /etc/goestools/goesproc-goesr.conf && ! sudo grep -q "USRG_GeoFusion" /etc/goestools/goesproc-goesr.conf; then
	sudo cp -p /etc/goestools/goesproc-goesr.conf /etc/goestools/goesproc-goesr.conf.before-geofusion
	__tmp="$(mktemp)"
	if sudo python3 "$REPO/scripts/add-geofusion.py" /etc/goestools/goesproc-goesr.conf "$__tmp" >/dev/null; then
		sudo install -m 644 "$__tmp" /etc/goestools/goesproc-goesr.conf
		ok "USRG_GeoFusion added to goesproc config (backup: goesproc-goesr.conf.before-geofusion)"
	else
		warn "could not add USRG_GeoFusion to your goesproc config; it is unchanged"
	fi
	rm -f "$__tmp"
fi
# GeoMosaic maps (Dec 2026): a GOES-19 station keeps the GOES-18 Channel 13 that GOES-19
# relays. Add that handler to a kept config.
if [ "$COMPOSITES" = yes ] && [ "$SAT" = goes19 ] && ! sudo grep -q 'origin = "goes18"' /etc/goestools/goesproc-goesr.conf; then
	sudo cp -p /etc/goestools/goesproc-goesr.conf /etc/goestools/goesproc-goesr.conf.before-composites
	printf '\n# GOES-18 images relayed by GOES-19 (added by install.sh for GeoMosaic maps)\n[[handler]]\ntype = "image"\norigin = "goes18"\nregions = [ "fd" ]\ndirectory = "./goes18/{region:short|lower}/{channel:short|lower}/{time:%%Y-%%m-%%d}"\nfilename = "goes18_{region:short}_{channel:short}_{time:%%Y%%m%%dT%%H%%M%%SZ}"\nformat = "jpg"\njson = false\n' \
		| sudo tee -a /etc/goestools/goesproc-goesr.conf >/dev/null
	ok "goesproc now keeps the GOES-18 images GOES-19 relays (backup: goesproc-goesr.conf.before-composites)"
fi
if [ "$COMPOSITES" = yes ]; then
	__rec="/usr/local/share/goestools/composite/goescomposite-$SAT.conf"
	if [ -f "$__rec" ]; then
		__tmp="$(mktemp)"
		sed -e "s#^root = .*#root = \"$DATA\"#" -e "s#^station = \"\"#station = \"${STATION//[\"&#]/}\"#" "$__rec" > "$__tmp"
		write_conf "$__tmp" /etc/goestools/goescomposite.conf
		rm -f "$__tmp"
	else
		warn "goescomposite recipe not found ($__rec): rebuild goestools to get it"
	fi
fi
# Himawari-9 Night LUT (Nov 2026): USRG_ActiveFires draws on it. Add it to a kept config.
if [ "$FIRES" = yes ] && sudo grep -q 'origin = "himawari8"' /etc/goestools/goesproc-goesr.conf \
	&& ! sudo grep -q 'himawari9/{region:short|lower}/NIGHTLUT/' /etc/goestools/goesproc-goesr.conf; then
	sudo cp -p /etc/goestools/goesproc-goesr.conf /etc/goestools/goesproc-goesr.conf.before-himawari-nightlut
	sudo tee -a /etc/goestools/goesproc-goesr.conf < "$REPO/goestools/snippets/himawari9-nightlut.conf" >/dev/null
	ok "Himawari-9 Night LUT added to goesproc config (backup: goesproc-goesr.conf.before-himawari-nightlut)"
fi
# GOES DCS (Nov 2026): add the dcs handler to a kept config
if [ "$DCS" = yes ] && ! sudo grep -q '^type = "dcs"' /etc/goestools/goesproc-goesr.conf; then
	sudo cp -p /etc/goestools/goesproc-goesr.conf /etc/goestools/goesproc-goesr.conf.before-dcs
	sed "s#@SAT@#$SAT#g" "$REPO/goestools/snippets/dcs.conf" | sudo tee -a /etc/goestools/goesproc-goesr.conf >/dev/null
	ok "GOES DCS added to goesproc config (backup: goesproc-goesr.conf.before-dcs)"
fi
sudo chmod 644 /etc/goestools/*.conf   # fixes configs written by older installer versions

sudo mkdir -p "$DATA" && sudo chown "$RUN_USER": "$DATA" && sudo chmod 755 "$DATA"
ok "imagery folder $DATA"
printf 'DATA="%s"\nKEEP_DAYS="%s"\nKEEP_TEXT_DAYS="2"\n' "$DATA" "$KEEP_DAYS" | sudo tee /etc/default/groundstation >/dev/null

# space weather from the internet: a folder the web server can write to
SPACE_NET_DIR=""
if [ "$SPACE_NET" = yes ]; then
	SPACE_NET_DIR="$DATA/spaceweather"
	sudo mkdir -p "$SPACE_NET_DIR" && sudo chown www-data:"$RUN_USER" "$SPACE_NET_DIR" && sudo chmod 775 "$SPACE_NET_DIR"
	# NASA's SDO movies are saved into the website's videos folder
	mkdir -p "$REPO/web/videos" && sudo chgrp www-data "$REPO/web/videos" && sudo chmod 775 "$REPO/web/videos"
fi

# GOES DCS folder: goesproc writes reports, the website writes the platform choice
DCS_DIR=""
if [ "$DCS" = yes ]; then
	DCS_DIR="$DATA/$SAT/dcs"
	sudo mkdir -p "$DCS_DIR/messages" && sudo chown "$RUN_USER":www-data "$DCS_DIR" "$DCS_DIR/messages" && sudo chmod 2775 "$DCS_DIR"
	# first choice: river and rain platforms within 100 km of the station (change it on the DCS page)
	sudo -u "$RUN_USER" python3 "$REPO/scripts/dcs-platforms.py" --dir "$DCS_DIR" --if-new --no-build \
		--lat "$LAT" --lon "$LON" --radius 100 --measure river,rain >/dev/null || true
	sudo chmod 664 "$DCS_DIR/dcs-settings.json" 2>/dev/null || true
fi

# ------------------------------------------------------------------ website config
say "Website configuration"
python3 "$REPO/scripts/make-site-config.py" --data "$DATA" --sat "$SAT" \
	--goesproc /etc/goestools/goesproc-goesr.conf --web "$REPO/web" \
	--videos-config "$REPO/scripts/video24config.ini" \
	--name "$STATION" --location "$LOCATION" --lat "$LAT" --lon "$LON" --timezone "$TZ_NAME" \
	--state "$NWS_STATE" --wxzone "$NWS_ZONE" --orig "$NWS_ORIG" --radar "$RADAR" \
	${SOLAR:+--solar "$SOLAR"} ${SPACE_NET_DIR:+--space-net "$SPACE_NET_DIR"} \
	$([ "$FIRES" = yes ] && echo --fires) $([ "$COMPOSITES" = yes ] && echo --composites) ${DCS_DIR:+--dcs "$DCS_DIR"}
if [ -n "$SPACE_NET_DIR" ]; then
	ok "Space weather from the internet turned on: press the button on the Space Weather page to download"
fi
if [ -n "$SOLAR" ]; then
	if sudo -u www-data test -r "$SOLAR" -a -x "$SOLAR" 2>/dev/null; then ok "Space Weather pages turned on ($SOLAR)"
	else warn "The web server can't read $SOLAR - make it readable (e.g. chmod o+rx) or the Space Weather pages stay empty"; fi
fi
mkdir -p "$REPO/web/videos"
chmod 755 "$REPO" "$REPO/web" "$REPO/web/videos"
[ -n "$SPACE_NET_DIR" ] && sudo chgrp www-data "$REPO/web/videos" && sudo chmod 775 "$REPO/web/videos"
ok "web/config/*.ini, lab/lab-config.js, scripts/video24config.ini"

# ------------------------------------------------------------------ Apache
say "Web server (Apache + PHP)"
sudo tee /etc/apache2/sites-available/groundstation.conf >/dev/null <<EOF
# USRadioguy GOESTOOLS Ground Station - written by install.sh
<VirtualHost *:80>
	DocumentRoot $REPO/web
	<Directory $REPO/web>
		Options -Indexes +FollowSymLinks
		AllowOverride All
		Require all granted
	</Directory>
	ErrorLog \${APACHE_LOG_DIR}/groundstation-error.log
	CustomLog \${APACHE_LOG_DIR}/groundstation-access.log combined
</VirtualHost>
EOF
sudo a2enmod -q rewrite headers >/dev/null
sudo a2dissite -q 000-default >/dev/null 2>&1 || true
sudo a2ensite -q groundstation >/dev/null
if [ $HAVE_SYSTEMD = 1 ]; then sudo systemctl reload-or-restart apache2; else sudo apache2ctl -k graceful 2>/dev/null || sudo apache2ctl start; fi
ok "website served from $REPO/web"

# ------------------------------------------------------------------ an older goestools setup?
# Older guides start goesrecv/goesproc from /etc/rc.local (often inside screen),
# a crontab @reboot line, or their own systemd units. Left running, the old goesrecv
# keeps the SDR (the new one dies with signal=ABRT, and the website shows no SDR
# stats) and the old goesproc saves a second copy of every image.
OLD_RC=""; OLD_CRON=""; OLD_UNITS=""; OLD_PROCS=""; OLD_OUT=""
grep -qsE '^[^#]*goes(recv|proc)' /etc/rc.local && OLD_RC=1
for __u in root "$RUN_USER"; do
	sudo crontab -l -u "$__u" 2>/dev/null | grep -qE '^[^#]*goes(recv|proc)' && OLD_CRON="$OLD_CRON $__u"
done
for __f in /etc/systemd/system/*.service /lib/systemd/system/*.service; do
	[ -f "$__f" ] || continue
	case "$(basename "$__f")" in goesrecv.service|goesproc.service) continue;; esac
	grep -qE '^ExecStart=.*goes(recv|proc)' "$__f" && OLD_UNITS="$OLD_UNITS $(basename "$__f")"
done
if [ $HAVE_SYSTEMD = 1 ]; then
	__ours="$(systemctl show -p MainPID --value goesrecv.service 2>/dev/null) $(systemctl show -p MainPID --value goesproc.service 2>/dev/null)"
else __ours=""; fi
for __pid in $(pgrep -x goesrecv; pgrep -x goesproc); do
	case " $__ours " in *" $__pid "*) ;; *) OLD_PROCS="$OLD_PROCS $__pid";; esac
done
# where the old goesproc saved images (from rc.local, crontab or running processes)
OLD_OUT="$( { grep -hoE -- "--out[= ]+[^ \"']+" /etc/rc.local 2>/dev/null
              for __u in root "$RUN_USER"; do sudo crontab -l -u "$__u" 2>/dev/null; done | grep -oE -- "--out[= ]+[^ \"']+"
              for __pid in $OLD_PROCS; do tr '\0' ' ' < /proc/$__pid/cmdline 2>/dev/null | grep -oE -- "--out[= ]+[^ \"']+"; done
            } | sed -E 's/--out[= ]+//' | sort -u | grep -vx "$DATA" | tr '\n' ' ' || true)"

if [ -n "$OLD_RC$OLD_CRON$OLD_UNITS$OLD_PROCS" ]; then
	say "Older goestools setup found"
	[ -n "$OLD_RC" ]    && echo "    /etc/rc.local starts goesrecv/goesproc"
	[ -n "$OLD_CRON" ]  && echo "    crontab starts goesrecv/goesproc for:$OLD_CRON"
	[ -n "$OLD_UNITS" ] && echo "    other systemd services:$OLD_UNITS"
	[ -n "$OLD_PROCS" ] && echo "    old goesrecv/goesproc still running (process$OLD_PROCS)"
	echo "    Left running, the old goesrecv keeps the SDR and every image is saved twice."
	ask TAKEOVER "Turn the old setup off (backups are kept) and use the new services? yes/no" "yes"
	if [[ $TAKEOVER == y* ]]; then
		if [ -n "$OLD_RC" ]; then
			sudo cp -p /etc/rc.local /etc/rc.local.before-groundstation
			sudo sed -i -E 's/^([^#]*goes(recv|proc).*)$/# turned off by groundstation install.sh: \1/' /etc/rc.local
			ok "/etc/rc.local: old lines commented out (backup: /etc/rc.local.before-groundstation)"
		fi
		for __u in $OLD_CRON; do
			sudo crontab -l -u "$__u" 2>/dev/null | sudo tee "/var/backups/crontab.$__u.before-groundstation" >/dev/null
			sudo crontab -l -u "$__u" | sed -E 's/^([^#]*goes(recv|proc).*)$/# turned off by groundstation install.sh: \1/' | sudo crontab -u "$__u" -
			ok "crontab ($__u): old lines commented out (backup: /var/backups/crontab.$__u.before-groundstation)"
		done
		for __u in $OLD_UNITS; do
			sudo systemctl disable --now "$__u" >/dev/null 2>&1 && ok "stopped and disabled $__u"
		done
		if [ -n "$OLD_PROCS" ]; then
			sudo kill $OLD_PROCS 2>/dev/null || true; sleep 2; sudo kill -9 $OLD_PROCS 2>/dev/null || true
			ok "stopped the old goesrecv/goesproc"
		fi
		for __d in $OLD_OUT; do
			if [ -d "$__d" ]; then warn "Old images are still in $__d ($(du -sh "$__d" 2>/dev/null | cut -f1)). New images go to $DATA. Delete the old folder when you no longer need it:  rm -rf \"$__d\""; fi
		done
	else
		warn "Old setup left as is: the new goesrecv will probably fail (SDR busy) until you turn it off."
	fi
fi

# ------------------------------------------------------------------ services
say "Services"
for u in goesrecv.service goesproc.service groundstation-videos.service groundstation-videos.timer groundstation-cleanup.service groundstation-cleanup.timer groundstation-fires.service groundstation-fires.timer groundstation-composite.service groundstation-composite.timer groundstation-dcs.service groundstation-dcs.timer groundstation-watchdog.service; do
	sed -e "s#@USER@#$RUN_USER#g" -e "s#@DATA@#$DATA#g" -e "s#@REPO@#$REPO#g" -e "s#@DCS@#${DCS_DIR:-$DATA/$SAT/dcs}#g" "$REPO/systemd/$u" | sudo tee "/etc/systemd/system/$u" >/dev/null
done
if [ $HAVE_SYSTEMD = 1 ]; then
	sudo systemctl daemon-reload
	sudo systemctl enable goesrecv.service goesproc.service groundstation-cleanup.timer >/dev/null
	sudo systemctl restart goesrecv.service goesproc.service >/dev/null
	sudo systemctl start groundstation-cleanup.timer >/dev/null
	if [[ $LOOPS == y* ]]; then sudo systemctl enable --now groundstation-videos.timer >/dev/null; ok "video loops every 30 min"
	else sudo systemctl disable --now groundstation-videos.timer >/dev/null 2>&1 || true; ok "video loops off (enable later: sudo systemctl enable --now groundstation-videos.timer)"; fi
	if [ "$FIRES" = yes ]; then
		sudo systemctl enable --now groundstation-fires.timer >/dev/null
		sudo systemctl start --no-block groundstation-fires.service >/dev/null 2>&1 || true
		ok "active fires: NASA FIRMS download twice a day (06:15 and 18:15), first one now"
	else sudo systemctl disable --now groundstation-fires.timer >/dev/null 2>&1 || true; fi
	if [ "$COMPOSITES" = yes ] && [ -f /etc/goestools/goescomposite.conf ]; then
		sudo systemctl enable --now groundstation-composite.timer >/dev/null
		ok "GeoMosaic maps every 10 minutes (Earth Lab GeoMosaic page; by hand: goescomposite --config /etc/goestools/goescomposite.conf --verbose)"
	else sudo systemctl disable --now groundstation-composite.timer >/dev/null 2>&1 || true; fi
	if [ "$DCS" = yes ]; then
		sudo systemctl enable --now groundstation-dcs.timer >/dev/null
		sudo systemctl start --no-block groundstation-dcs.service >/dev/null 2>&1 || true
		ok "GOES DCS: platform list downloads now and weekly; choose platforms on the Earth Lab DCS page"
	else sudo systemctl disable --now groundstation-dcs.timer >/dev/null 2>&1 || true; fi
	if [ "$WATCHDOG" = yes ]; then
		WD_INI=/etc/groundstation/watchdog.ini
		if ! sudo test -f "$WD_INI"; then
			__procs="goesrecv, goesproc"; command -v apache2 >/dev/null && __procs="$__procs, apache2"
			__ntfy=""; [ "${WD_NTFY:-none}" != none ] && __ntfy="$WD_NTFY"
			__mail=""; [ "${WD_EMAIL:-none}" != none ] && __mail="$WD_EMAIL"
			__pass=""
			if [ -n "$__mail" ] && [ "$NONINTERACTIVE" != 1 ]; then
				echo "    Gmail app password for $__mail: the 16 characters Google shows in 4 groups of 4 (type them without the spaces), from myaccount.google.com/apppasswords"
				for __try in 1 2 3; do
					read -r -s -p "    App password (it won't show; Enter to skip and add it later): " __pass || true; echo
					__pass="${__pass// /}"
					[ -z "$__pass" ] && break
					[[ $__pass =~ ^[A-Za-z0-9]{16}$ ]] && break
					warn "that was ${#__pass} characters - a Gmail app password is 16 characters"; __pass=""
				done
				[ -z "$__pass" ] && warn "no password saved - later run:  python3 $REPO/scripts/watchdog.py --set-password"
			fi
			sudo mkdir -p /etc/groundstation
			STATION="$STATION" DATA="$DATA" PROCS="$__procs" NTFY="$__ntfy" MAIL="$__mail" PASS="$__pass" python3 - "$REPO/scripts/watchdog.ini.example" <<'PYEOF' | sudo tee "$WD_INI" >/dev/null
import os, re, sys
t = open(sys.argv[1]).read()
def put(k, v):
	global t
	t = re.sub(r'(?m)^(' + k + r'\s*=).*$', lambda m: m.group(1) + (' ' + v if v else ''), t, count=1)
put('name', os.environ['STATION']); put('data', os.environ['DATA']); put('processes', os.environ['PROCS'])
put('ntfy_topic', os.environ['NTFY']); put('email_to', os.environ['MAIL'])
if os.environ['MAIL'] and '@gmail.' in os.environ['MAIL'].lower():
	put('smtp_user', os.environ['MAIL']); put('email_from', os.environ['MAIL'])
put('smtp_password', os.environ['PASS'])
sys.stdout.write(t)
PYEOF
			unset __pass
			sudo chown "$RUN_USER": "$WD_INI"; sudo chmod 600 "$WD_INI"
			ok "watchdog settings: $WD_INI"
		else ok "watchdog settings kept: $WD_INI"; fi
		sudo systemctl enable groundstation-watchdog.service >/dev/null
		sudo systemctl restart groundstation-watchdog.service >/dev/null
		if python3 "$REPO/scripts/watchdog.py" --config "$WD_INI" --test >/dev/null 2>&1; then ok "Watson is on duty - a test message was sent to you"
		else warn "watchdog running, but the test message didn't go out: check $WD_INI, then  python3 $REPO/scripts/watchdog.py --test"; fi
	else sudo systemctl disable --now groundstation-watchdog.service >/dev/null 2>&1 || true; fi
	ok "goesrecv, goesproc and nightly cleanup running"
else
	warn "systemd not running here - services installed but not started"
fi
# ------------------------------------------------------------------ network share (optional)
if [[ ${SHARE:-no} == y* ]]; then
	say "Network share for a Windows PC"
	sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q samba >/dev/null
	if ! grep -q '^\[goes\]' /etc/samba/smb.conf; then
		printf '\n# USRadioguy GOESTOOLS Ground Station - written by install.sh\n[goes]\n   path = %s\n   read only = yes\n   browseable = yes\n   valid users = %s\n' "$DATA" "$RUN_USER" \
			| sudo tee -a /etc/samba/smb.conf >/dev/null
	fi
	if ! sudo pdbedit -L 2>/dev/null | grep -q "^$RUN_USER:"; then
		if [ "$NONINTERACTIVE" = 1 ]; then warn "Set the share password later with:  sudo smbpasswd -a $RUN_USER"
		else echo "    Choose a password for the share. Windows asks for it once (it can match your Pi password):"
			sudo smbpasswd -a "$RUN_USER"; fi
	fi
	[ $HAVE_SYSTEMD = 1 ] && sudo systemctl restart smbd
	SHARE_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
	ok "imagery shared read-only as  \\\\${SHARE_IP}\\goes   (user: $RUN_USER)"
fi


IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
cat <<EOF

   ✅  Done!

   Open the website from any browser on your network:
       http://${IP:-<this-pi-address>}/          classic view
       http://${IP:-<this-pi-address>}/lab/      Lab view

   Images appear a few minutes after goesrecv locks on (point the dish,
   then watch:  journalctl -u goesrecv -f ).
   Settings:  $REPO/web/config/station.ini   (name, receivers, Grafana)
              /etc/goestools/goesrecv.conf    (gain, SDR)
   Update later:  cd $REPO && git pull && ./install.sh
   Install log:   ${LOG:-(not saved)}

   Original software:
     * Vitality GOES: (c) 2022-2025 Jamie Vital
         https://github.com/JVital2013/vitality-goes
     * goestools: (c) Pieter Noordhuis and contributors
         https://github.com/pietern/goestools
     * USRadioguy additions (Lab view, HUD, themes, LUTs, Himawari support,
       Pi installer, Linux scripts): (c) 2023-2026 Carl Reinemann
         https://usradioguy.com/

   Security: keep the site on your home network (don't port-forward it);
   for access from outside, use Tailscale (see README). Keep the Pi
   updated:  sudo apt update && sudo apt full-upgrade
$( [ -f /var/run/reboot-required ] && printf '\n   ⚠️  OS updates need a restart to finish:  sudo reboot\n' )

   Please visit usradioguy.com and donate today to help keep the site
   and software running!   ☕  https://ko-fi.com/usradioguy

EOF
