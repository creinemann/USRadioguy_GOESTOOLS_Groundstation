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

# ---- picture library (Pillow). Old Raspberry Pi OS (Buster) can no longer
# reach its package server, so fall back to pip (piwheels) for this user.
have_pil() { sudo -u "$RUN_USER" python3 -c "import PIL.Image" 2>/dev/null; }
if ! have_pil; then
	sudo apt-get update -qq 2>/dev/null || true
	sudo apt-get install -y -qq python3-pil 2>/dev/null || true
fi
if ! have_pil; then
	echo "  apt could not install python3-pil; trying pip instead..."
	if ! python3 -m pip --version >/dev/null 2>&1; then
		sudo apt-get install -y -qq python3-pip 2>/dev/null || true
	fi
	if python3 -m pip --version >/dev/null 2>&1; then
		sudo -u "$RUN_USER" python3 -m pip install --user --quiet "pillow<10" || true
	elif command -v curl >/dev/null; then
		curl -fsSL https://bootstrap.pypa.io/pip/3.7/get-pip.py -o /tmp/get-pip.py \
			&& sudo -u "$RUN_USER" python3 /tmp/get-pip.py --user --quiet \
			&& sudo -u "$RUN_USER" python3 -m pip install --user --quiet "pillow<10" || true
	fi
fi
if have_pil; then ok "Python picture library"
else echo "  [X]  Could not install the Python picture library (Pillow). Fire images need it."; exit 1; fi

# ---- Himawari-9 Night LUT (only on a station whose goesproc config has Himawari)
CONF="$(ps -o args= -C goesproc 2>/dev/null | sed -n 's/.*\(-c\|--config\)[ =]\([^ ]*\).*/\2/p' | head -1)"
if [ -n "$CONF" ] && [ -f "$CONF" ] && grep -q 'origin = "himawari8"' "$CONF"; then
	if grep -q 'himawari9/{region:short|lower}/NIGHTLUT/' "$CONF"; then
		ok "Himawari-9 Night LUT already in $CONF"
	else
		# use the folder this station's own Himawari color tables are in
		LUTDIR=""
		for f in "$(grep -o '"[^"]*himawari9_night_lut.png"' "$CONF" | head -1 | tr -d '"')" \
			/usr/local/share/goestools/usradioguy/himawari9_night_lut.png /usr/share/goestools/usradioguy/himawari9_night_lut.png; do
			[ -n "$f" ] && [ -f "$f" ] && { LUTDIR="$(dirname "$f")"; break; }
		done
		[ -z "$LUTDIR" ] && LUTDIR="$(dirname "$(sudo find / -xdev -name himawari9_night_lut.png -print -quit 2>/dev/null)" 2>/dev/null || true)"
	fi
	if [ -n "${LUTDIR:-}" ] && [ "$LUTDIR" != "." ] && [ -f "$LUTDIR/himawari9_vs_curve.png" ] && [ -f "$LUTDIR/himawari9_ir_curve.png" ]; then
		sudo cp -p "$CONF" "$CONF.before-himawari-nightlut"
		sed "s#/usr/local/share/goestools/usradioguy#$LUTDIR#g" "$REPO/goestools/snippets/himawari9-nightlut.conf" | sudo tee -a "$CONF" >/dev/null
		ok "Himawari-9 Night LUT added to $CONF (backup: $(basename "$CONF").before-himawari-nightlut)"
		if systemctl list-units --type=service --all 2>/dev/null | grep -q 'goesproc'; then
			svc="$(systemctl list-units --type=service --all --no-legend | awk '/goesproc/{print $1; exit}')"
			sudo systemctl restart "$svc" && ok "restarted $svc"
		else
			warn "restart goesproc yourself so it starts making the Himawari-9 Night LUT"
		fi
	elif ! grep -q 'himawari9/{region:short|lower}/NIGHTLUT/' "$CONF"; then
		warn "Himawari-9 Night LUT not added: the Himawari color tables (himawari9_night_lut.png) are not on this Pi."
		warn "The Himawari-9 fire image will use the infrared full disk instead."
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
