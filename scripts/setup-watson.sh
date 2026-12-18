#!/usr/bin/env bash
# setup-watson.sh - add Watson, the station watchdog, to a Pi that runs
# goestools without the ground station installer (Dec 2026).
# Named after Carl's dog Watson, who never misses anything either.
#
#   cd ~/groundstation && git pull        (or clone it, see README)
#   bash scripts/setup-watson.sh                       # finds your imagery folder, asks the rest
#   bash scripts/setup-watson.sh /home/pi/goes         # or give the imagery folder
#
# 1. writes /etc/groundstation/watchdog.ini (kept if it's already there;
#    RECONFIGURE=1 to write it again)
# 2. asks for the Gmail app password and/or ntfy topic, sends a test message
# 3. installs and starts the groundstation-watchdog service
# Change settings later in /etc/groundstation/watchdog.ini, then:
#   sudo systemctl restart groundstation-watchdog
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
WD_INI=/etc/groundstation/watchdog.ini
ok()   { echo "  [ok] $*"; }
warn() { echo "  [!]  $*"; }
die()  { echo "  [X]  $*"; exit 1; }
ask()  { local a; read -r -p "  $1 [$2]: " a || true; printf '%s' "${a:-$2}"; }

[ "$(id -u)" -ne 0 ] || die "Run as your normal user (it uses sudo when needed), not as root."
[ -f "$REPO/scripts/watchdog.py" ] || die "Run this from the ground station repository (scripts/setup-watson.sh)."
command -v python3 >/dev/null || die "python3 is needed:  sudo apt install python3"
cat <<'EOF'

   🐕  Watson, the station watchdog
   Checks this station every minute and emails or messages you when something
   goes wrong (goesrecv/goesproc stopped, signal lost, disk full, no new images,
   gaps in the imagery) and again when it's fixed.

EOF

# ---- imagery folder: goesproc's --out, or look for it
DATA="${1:-}"
if [ -z "$DATA" ]; then
	for pid in $(pgrep -x goesproc || true); do
		DATA="$(tr '\0' '\n' < /proc/$pid/cmdline 2>/dev/null | awk 'p{print; exit} $0=="--out"||$0=="-o"{p=1}')"
		[ -z "$DATA" ] && DATA="$(readlink -f /proc/$pid/cwd 2>/dev/null || true)"
		[ -n "$DATA" ] && break
	done
	if [ -z "$DATA" ] || [ ! -d "$DATA" ]; then
		hit="$(sudo find /home /mnt /media /srv /opt /var /data -xdev -maxdepth 6 -type d \
			\( -path '*/goes19/fd' -o -path '*/goes18/fd' -o -path '*/himawari9/fd' \) -print -quit 2>/dev/null || true)"
		DATA="${hit%/*/fd}"
	fi
	[ -n "$DATA" ] && [ -d "$DATA" ] || die "Could not find your imagery folder. Run again with its path, e.g.: bash $0 /home/pi/goes"
	DATA="$(ask "Imagery folder (goesproc --out)" "$DATA")"
fi
DATA="${DATA%/}"
[ -d "$DATA" ] || die "No such folder: $DATA"
RUN_USER="$(id -un)"
echo "  Imagery folder: $DATA"

# ---- settings
if sudo test -f "$WD_INI" && sudo test -s "$WD_INI" && [ "${RECONFIGURE:-0}" != 1 ]; then
	ok "keeping your settings in $WD_INI (RECONFIGURE=1 to write them again)"
else
	if [ -d "$DATA/goes19" ]; then defname="GOES-19 station"
	elif [ -d "$DATA/goes18" ]; then defname="GOES-18 station"
	else defname="$(hostname)"; fi
	NAME="$(ask "Station name (shown in the messages)" "$defname")"
	PROCS="goesrecv, goesproc"; pgrep -x apache2 >/dev/null && PROCS="$PROCS, apache2"
	echo "  Watson can email you (Gmail, with an app password) and/or message your phone"
	echo "  with the free ntfy app. Press Enter to skip either one."
	MAIL="$(ask "Email address for alerts" "none")"; [ "$MAIL" = none ] && MAIL=""
	NTFY="$(ask "ntfy topic for phone alerts (letters, numbers, - and _ only)" "none")"; [ "$NTFY" = none ] && NTFY=""
	if [ -n "$NTFY" ]; then
		t="$(printf '%s' "$NTFY" | tr ' ' '-' | tr -cd 'A-Za-z0-9_-' | cut -c1-64)"
		[ "$t" != "$NTFY" ] && warn "ntfy topics can't have spaces or symbols - using: $t"
		NTFY="$t"
	fi
	[ -n "$MAIL$NTFY" ] || warn "no email or ntfy topic: Watson will only log (add them later in $WD_INI)"
	sudo mkdir -p /etc/groundstation
	NAME="$NAME" DATA="$DATA" PROCS="$PROCS" NTFY="$NTFY" MAIL="$MAIL" python3 - "$REPO/scripts/watchdog.ini.example" <<'PYEOF' | sudo tee "$WD_INI" >/dev/null
import os, re, sys
t = open(sys.argv[1]).read()
def put(k, v):
	global t
	t = re.sub(r'(?m)^(' + k + r'\s*=).*$', lambda m: m.group(1) + (' ' + v if v else ''), t, count=1)
put('name', os.environ['NAME']); put('data', os.environ['DATA']); put('processes', os.environ['PROCS'])
put('ntfy_topic', os.environ['NTFY']); put('email_to', os.environ['MAIL'])
if '@gmail.' in os.environ['MAIL'].lower():
	put('smtp_user', os.environ['MAIL']); put('email_from', os.environ['MAIL'])
sys.stdout.write(t)
PYEOF
	sudo chown "$RUN_USER": "$WD_INI"; sudo chmod 600 "$WD_INI"
	ok "settings written: $WD_INI"
	if [ -n "$MAIL" ]; then
		echo "  Gmail app password: make one at myaccount.google.com/apppasswords (2-Step Verification"
		echo "  must be on). Google shows 4 groups of 4; type the 16 characters without the spaces."
		python3 "$REPO/scripts/watchdog.py" --config "$WD_INI" --set-password || warn "no password saved - later: python3 $REPO/scripts/watchdog.py --set-password"
	fi
fi
sudo chown "$RUN_USER": "$WD_INI"; sudo chmod 600 "$WD_INI"

# ---- try it
echo
python3 "$REPO/scripts/watchdog.py" --config "$WD_INI" --test || warn "the test message didn't go out - check $WD_INI"
echo
echo "  What Watson sees right now:"
python3 "$REPO/scripts/watchdog.py" --config "$WD_INI" --once | sed 's/^/    /'

# ---- service
sed -e "s#@USER@#$RUN_USER#g" -e "s#@REPO@#$REPO#g" "$REPO/systemd/groundstation-watchdog.service" \
	| sudo tee /etc/systemd/system/groundstation-watchdog.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable groundstation-watchdog >/dev/null 2>&1
sudo systemctl restart groundstation-watchdog
ok "Watson is on duty (service groundstation-watchdog)"
cat <<EOF

   Settings:   $WD_INI   (then: sudo systemctl restart groundstation-watchdog)
   Watch him:  journalctl -u groundstation-watchdog -f
   Update:     cd $REPO && git pull && sudo systemctl restart groundstation-watchdog

EOF
