#!/usr/bin/env bash
# setup-fires-only.sh - add USRG_ActiveFires to a Pi that runs goestools
# without the ground station installer (Nov 2026).
#
#   git clone https://github.com/creinemann/USRadioguy_GOESTOOLS_Groundstation.git ~/groundstation
#   bash ~/groundstation/scripts/setup-fires-only.sh            # finds your imagery folder
#   bash ~/groundstation/scripts/setup-fires-only.sh /path/to/goesproc/output
#
# Sets up the twice-a-day NASA FIRMS download (needs internet), and on a
# station that receives Himawari-9 adds the Himawari-9 Night LUT to goesproc.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
ok()   { echo "  [ok] $*"; }
warn() { echo "  [!]  $*"; }

# ---- imagery folder: the one holding goes19/, goes18/ or himawari9/
DATA="${1:-}"
if [ -z "$DATA" ]; then
	hit="$(sudo find /home /mnt /media /srv /opt /var /data -xdev -maxdepth 6 -type d \
		\( -path '*/goes19/fd/CUSTOMLUT_NIGHT' -o -path '*/goes18/fd/CUSTOMLUT_NIGHT' \
		   -o -path '*/goes19/fd/ch13' -o -path '*/goes18/fd/ch13' -o -path '*/himawari9/fd' \) \
		-print -quit 2>/dev/null || true)"
	[ -n "$hit" ] || { echo "Could not find your goesproc imagery folder. Run again with its path, e.g.:"; echo "  bash $0 /home/pi/goes"; exit 1; }
	DATA="${hit%%/goes19/*}"; DATA="${DATA%%/goes18/*}"; DATA="${DATA%%/himawari9/*}"
fi
[ -d "$DATA" ] || { echo "No such folder: $DATA"; exit 1; }
RUN_USER="$(stat -c %U "$DATA")"
echo "Imagery folder: $DATA (owner $RUN_USER)"

# ---- picture library
if ! python3 -c "import PIL" 2>/dev/null; then
	sudo apt-get update -qq && sudo apt-get install -y -qq python3-pil
fi
ok "Python picture library"

# ---- Himawari-9 Night LUT (only on a station whose goesproc config has Himawari)
CONF="$(ps -o args= -C goesproc 2>/dev/null | sed -n 's/.*\(-c\|--config\)[ =]\([^ ]*\).*/\2/p' | head -1)"
if [ -n "$CONF" ] && [ -f "$CONF" ] && grep -q 'origin = "himawari8"' "$CONF"; then
	if grep -q 'himawari9/{region:short|lower}/NIGHTLUT/' "$CONF"; then
		ok "Himawari-9 Night LUT already in $CONF"
	elif [ ! -f /usr/local/share/goestools/usradioguy/himawari9_night_lut.png ]; then
		warn "Himawari-9 Night LUT not added: USRadioguy goestools color tables not found in /usr/local/share/goestools/usradioguy"
	else
		sudo cp -p "$CONF" "$CONF.before-himawari-nightlut"
		sudo tee -a "$CONF" < "$REPO/goestools/snippets/himawari9-nightlut.conf" >/dev/null
		ok "Himawari-9 Night LUT added to $CONF (backup: $(basename "$CONF").before-himawari-nightlut)"
		if systemctl list-units --type=service --all 2>/dev/null | grep -q 'goesproc'; then
			svc="$(systemctl list-units --type=service --all --no-legend | awk '/goesproc/{print $1; exit}')"
			sudo systemctl restart "$svc" && ok "restarted $svc"
		else
			warn "restart goesproc yourself so it starts making the Himawari-9 Night LUT"
		fi
	fi
elif [ -z "$CONF" ]; then
	warn "goesproc is not running, so its config was not checked for Himawari-9"
fi

# ---- twice-a-day timer
for u in groundstation-fires.service groundstation-fires.timer; do
	sed -e "s#@USER@#$RUN_USER#g" -e "s#@DATA@#$DATA#g" -e "s#@REPO@#$REPO#g" "$REPO/systemd/$u" \
		| sudo tee "/etc/systemd/system/$u" >/dev/null
done
sudo systemctl daemon-reload
sudo systemctl enable --now groundstation-fires.timer >/dev/null
ok "active fires: NASA FIRMS download twice a day (06:15 and 18:15)"

echo "Making the first fire images now..."
sudo systemctl start groundstation-fires.service || true
journalctl -u groundstation-fires.service -n 12 --no-pager -o cat || true
