#!/usr/bin/env bash
# setup-dcs-only.sh - add GOES DCS (river gauges, rain gauges, weather
# stations) to a Pi that runs goestools without the ground station
# installer (Nov 2026).
#
#   cd ~/groundstation && git pull        (or clone it, see README)
#   LAT=43.45 LON=-88.62 bash scripts/setup-dcs-only.sh          # finds your imagery folder
#   LAT=.. LON=.. bash scripts/setup-dcs-only.sh /home/pi/goes goes19
#
# 1. makes sure goesproc can decode DCS (rebuilds goestools if it is older
#    than the DCS update; that takes 10-20 minutes on a Pi 4)
# 2. adds the "dcs" handler to the running goesproc config
# 3. downloads the NWS platform list (needs internet) now and weekly, and
#    starts with river and rain platforms within 100 km of LAT/LON
# 4. restarts goesproc
# Choose platforms afterwards on the Earth Lab DCS page.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
ok()   { echo "  [ok] $*"; }
warn() { echo "  [!]  $*"; }
die()  { echo "  [X]  $*"; exit 1; }

# ---- imagery folder and satellite
DATA="${1:-}"
if [ -z "$DATA" ]; then
	hit="$(sudo find /home /mnt /media /srv /opt /var /data -xdev -maxdepth 6 -type d \
		\( -path '*/goes19/fd/ch13' -o -path '*/goes18/fd/ch13' -o -path '*/goes19/fd/CUSTOMLUT_NIGHT' -o -path '*/goes18/fd/CUSTOMLUT_NIGHT' \) \
		-print -quit 2>/dev/null || true)"
	[ -n "$hit" ] || die "Could not find your goesproc imagery folder. Run again with its path, e.g.: bash $0 /home/pi/goes goes19"
	DATA="${hit%%/goes19/*}"; DATA="${DATA%%/goes18/*}"
fi
[ -d "$DATA" ] || die "No such folder: $DATA"
SAT="${2:-}"
[ -z "$SAT" ] && { [ -d "$DATA/goes19" ] && SAT=goes19 || SAT=goes18; }
RUN_USER="$(stat -c %U "$DATA")"
DCS_DIR="$DATA/$SAT/dcs"
echo "Imagery folder: $DATA ($SAT, owner $RUN_USER)"

# ---- goesproc with DCS support
GP="$(command -v goesproc || true)"
[ -n "$GP" ] || die "goesproc is not installed"
if grep -q "DCS: watching" "$GP" 2>/dev/null; then
	ok "goesproc already decodes DCS ($GP)"
else
	echo "  goesproc is older than the DCS update - rebuilding goestools..."
	SRC=""
	for d in $(sudo find /home /opt /usr/local/src -maxdepth 4 -type f -path '*/src/goesproc/handler_emwin.cc' 2>/dev/null); do
		s="${d%/src/goesproc/handler_emwin.cc}"
		if git -C "$s" remote get-url origin 2>/dev/null | grep -qi 'creinemann/goestools'; then SRC="$s"; break; fi
	done
	if [ -z "$SRC" ]; then
		SRC="/home/$RUN_USER/goestools-usradioguy"
		[ -d "$SRC" ] || sudo -u "$RUN_USER" git clone --recursive https://github.com/creinemann/goestools.git "$SRC"
	fi
	echo "  source: $SRC"
	if ! sudo -u "$RUN_USER" git -C "$SRC" pull --ff-only -q; then
		die "git pull failed in $SRC (local changes?). Update it by hand, then run this again."
	fi
	sudo -u "$RUN_USER" git -C "$SRC" submodule update --init --recursive -q
	sudo -u "$RUN_USER" mkdir -p "$SRC/build"
	if [ ! -f "$SRC/build/CMakeCache.txt" ]; then
		(cd "$SRC/build" && sudo -u "$RUN_USER" cmake -DCMAKE_INSTALL_PREFIX="$(dirname "$(dirname "$GP")")" .. >/dev/null)
	fi
	(cd "$SRC/build" && sudo -u "$RUN_USER" make -j"$(nproc)" >/tmp/goestools-build.log 2>&1) \
		|| { tail -20 /tmp/goestools-build.log; die "build failed (full log: /tmp/goestools-build.log)"; }
	(cd "$SRC/build" && sudo make install >/dev/null) || die "make install failed"
	GP="$(command -v goesproc)"
	grep -q "DCS: watching" "$GP" || die "goesproc at $GP still has no DCS support (is another copy first in PATH?)"
	ok "goestools rebuilt and installed ($GP)"
fi

# ---- dcs handler in the running goesproc config
CONF="$(ps -o args= -C goesproc 2>/dev/null | sed -n 's/.*\(-c\|--config\)[ =]\([^ ]*\).*/\2/p' | head -1)"
[ -n "$CONF" ] && [ -f "$CONF" ] || die "goesproc is not running, so its config could not be found"
if grep -q '^type = "dcs"' "$CONF"; then
	ok "DCS handler already in $CONF"
else
	sudo cp -p "$CONF" "$CONF.before-dcs"
	sed "s#@SAT@#$SAT#g" "$REPO/goestools/snippets/dcs.conf" | sudo tee -a "$CONF" >/dev/null
	ok "DCS handler added to $CONF (backup: $(basename "$CONF").before-dcs)"
fi

# ---- folder, first choice, weekly platform list
sudo mkdir -p "$DCS_DIR/messages"
sudo chown -R "$RUN_USER": "$DCS_DIR"
if [ -n "${LAT:-}" ] && [ -n "${LON:-}" ]; then
	sudo -u "$RUN_USER" python3 "$REPO/scripts/dcs-platforms.py" --dir "$DCS_DIR" --if-new --no-build \
		--lat "$LAT" --lon "$LON" --radius 100 --measure river,rain >/dev/null
	ok "first choice: river and rain platforms within 100 km (change it on the DCS page)"
else
	warn "no LAT/LON given: choose platforms on the Earth Lab DCS page"
fi
for u in groundstation-dcs.service groundstation-dcs.timer; do
	sed -e "s#@USER@#$RUN_USER#g" -e "s#@REPO@#$REPO#g" -e "s#@DCS@#$DCS_DIR#g" "$REPO/systemd/$u" \
		| sudo tee "/etc/systemd/system/$u" >/dev/null
done
sudo systemctl daemon-reload
sudo systemctl enable --now groundstation-dcs.timer >/dev/null
ok "platform list: downloads now and every Sunday"
sudo systemctl start groundstation-dcs.service || true
journalctl -u groundstation-dcs.service -n 6 --no-pager -o cat || true

# ---- restart goesproc
svc="$(systemctl list-units --type=service --all --no-legend 2>/dev/null | awk '/goesproc/{print $1; exit}')"
if [ -n "$svc" ]; then sudo systemctl restart "$svc" && ok "restarted $svc"
else
	# started some other way (rc.local, cron, screen): restart it with the same
	# command line and folder; skip if something else restarts it for us
	PID="$(pgrep -x goesproc | head -1)"
	if [ -n "$PID" ]; then
		CMD="$(ps -o args= -p "$PID")"; DIR="$(sudo readlink "/proc/$PID/cwd")"; OWNER="$(ps -o user= -p "$PID" | tr -d ' ')"
		sudo kill "$PID"; sleep 5
		if pgrep -x goesproc >/dev/null; then ok "goesproc restarted by your own startup"
		else
			(cd "$DIR" && sudo -u "$OWNER" nohup $CMD >/tmp/goesproc.log 2>&1 &)
			sleep 2
			if pgrep -x goesproc >/dev/null; then ok "restarted goesproc ($CMD, in $DIR); log: /tmp/goesproc.log"
			else warn "goesproc did not start again - run it yourself: cd $DIR && $CMD"; fi
		fi
	else warn "goesproc is not running - start it as you normally do"; fi
fi
echo "DCS reports go to $DCS_DIR/messages/ (one file a day). Check: cat $DCS_DIR/status.json"
