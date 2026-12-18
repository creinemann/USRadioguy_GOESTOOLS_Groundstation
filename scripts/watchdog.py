#!/usr/bin/env python3
"""
watchdog.py - Watson, the USRadioguy ground station watchdog (Dec 2026)
Named after Carl's dog Watson, who never misses anything either.

Runs on a receiver Pi and checks the station once a minute:
  * goesrecv / goesproc (and the web server) are running, and not crash-looping
  * signal lock, from goesrecv's decoder stats (packets a second, good packets, Viterbi)
  * memory, disk space on the imagery drive, CPU temperature, Pi under-voltage
  * new imagery is still being written
  * color images goesproc had to skip (band 2 / band 13 times too far apart)
  * gaps in the normal image cadence, marked "station" or "upstream (NOAA)" from the signal lock

Sends one message when a problem starts, one when it clears, a reminder while it
lasts, and an optional daily "all good". Messages go to a phone (ntfy) and/or email.
It also writes <imagery>/watchdog.json for the website.

Settings: /etc/groundstation/watchdog.ini (see watchdog.ini.example)
    python3 watchdog.py --test     send a test message and exit
    python3 watchdog.py --once     run every check once, print the results, send nothing
Only the Python 3 standard library is used.

Copyright 2026 Carl Reinemann (USRadioguy). GPL v3.
"""
import argparse, configparser, fnmatch, getpass, datetime as dt, json, os, re, smtplib, socket, ssl, statistics, struct, subprocess, sys, time, urllib.error, urllib.request
from email.message import EmailMessage
from email.utils import formataddr

CONFIG = '/etc/groundstation/watchdog.ini'
STATE = '/var/lib/groundstation-watchdog/state.json'
DATE_DIR = re.compile(r'^\d{4}-\d{2}-\d{2}$')
SKIP_DIRS = {'emwin', 'nws', 'text', 'dcs', 'composite', 'videos', 'lost+found', 'thumbs'}


# ------------------------------------------------------------------ settings
def load_config(path):
	c = configparser.ConfigParser(inline_comment_prefixes=(';', '#'))
	c.read_dict({
		'station': {'name': socket.gethostname(), 'data': '/srv/goes'},
		'notify': {'ntfy_server': 'https://ntfy.sh', 'ntfy_topic': '', 'ntfy_token': '',
			'email_to': '', 'email_from': '', 'smtp_server': 'smtp.gmail.com', 'smtp_port': '587',
			'smtp_user': '', 'smtp_password': '', 'remind_hours': '4', 'daily_summary': ''},
		'checks': {'interval': '60', 'processes': 'goesrecv, goesproc', 'restarts': '3',
			'stats': '127.0.0.1:6002', 'signal_minutes': '5', 'min_ok_percent': '50', 'max_viterbi': '0',
			'disk_percent': '85', 'memory_percent': '90', 'temp_c': '80', 'undervoltage': 'yes',
			'imagery_minutes': '30', 'color_skips': 'no', 'gaps': 'notify', 'gap_hours': '1', 'gap_ignore': 'USRG_*, fc, *LUT*, */m1/*, */m2/*'},
	})
	if not c.read(path):
		sys.exit(f'watchdog: no settings file at {path} (copy watchdog.ini.example there)')
	return c


def as_bool(v):
	return str(v).strip().lower() in ('1', 'yes', 'true', 'on')


# ------------------------------------------------------------------ the checks
def running_processes():
	"""{name: [pids]} from /proc (works whether goesproc runs from systemd, cron or rc.local)."""
	out = {}
	for d in os.listdir('/proc'):
		if not d.isdigit():
			continue
		try:
			with open(f'/proc/{d}/comm') as f:
				out.setdefault(f.read().strip(), []).append(int(d))
		except OSError:
			pass
	return out


def check_processes(cfg, st, now):
	names = [n.strip() for n in cfg.get('checks', 'processes').split(',') if n.strip()]
	procs = running_processes()
	res = {}
	seen = st.setdefault('pids', {})
	starts = st.setdefault('starts', {})
	limit = cfg.getint('checks', 'restarts')
	for n in names:
		pids = sorted(procs.get(n, []))
		key = 'proc:' + n
		if not pids:
			res[key] = (False, f'{n} is not running')
			continue
		main = pids[0]
		if seen.get(n) and seen[n] != main:
			starts.setdefault(n, []).append(now)
		seen[n] = main
		starts[n] = [t for t in starts.get(n, []) if now - t < 1800]
		if limit and len(starts[n]) >= limit:
			res[key] = (False, f'{n} has restarted {len(starts[n])} times in 30 minutes (crashing?)')
		else:
			res[key] = (True, f'{n} running')
	return res


def decoder_stats(addr, secs=3.0):
	"""Listen to goesrecv's decoder stats (nanomsg PUB, one JSON object per packet)."""
	host, port = addr.rsplit(':', 1)
	s = socket.create_connection((host, int(port)), timeout=2)
	try:
		s.sendall(b'\x00SP\x00\x00\x21\x00\x00')          # nanomsg hello: SUB
		s.settimeout(0.5)
		buf, hello, msgs, end = b'', False, [], time.time() + secs
		while time.time() < end:
			try:
				data = s.recv(65536)
			except socket.timeout:
				continue
			if not data:
				break
			buf += data
			if not hello:
				if len(buf) < 8:
					continue
				buf, hello = buf[8:], True
			while len(buf) >= 8:
				n = struct.unpack('>Q', buf[:8])[0]
				if n > 1 << 20:
					buf = b''
					break
				if len(buf) < 8 + n:
					break
				try:
					msgs.append(json.loads(buf[8:8 + n]))
				except ValueError:
					pass
				buf = buf[8 + n:]
	finally:
		s.close()
	n = len(msgs)
	ok = sum(1 for m in msgs if m.get('ok'))
	vit = [m.get('viterbi_errors', 0) for m in msgs]
	return {'pps': n / secs, 'ok_pct': 100.0 * ok / n if n else 0.0, 'viterbi': sum(vit) / len(vit) if vit else None}


def check_signal(cfg, st, now):
	addr = cfg.get('checks', 'stats').strip()
	if not addr or addr == 'off':
		return {}, None
	try:
		s = decoder_stats(addr)
	except OSError as e:
		st['lock'] = st.get('lock', [])[-200:]
		return {'signal': (False, f'cannot read goesrecv stats at {addr} ({e.strerror or e})')}, None
	min_ok = cfg.getfloat('checks', 'min_ok_percent')
	max_vit = cfg.getfloat('checks', 'max_viterbi')
	bad = s['pps'] < 0.5 or s['ok_pct'] < min_ok or (max_vit > 0 and s['viterbi'] is not None and s['viterbi'] > max_vit)
	hist = [h for h in st.get('lock', []) if now - h[0] < 6 * 3600]
	hist.append([int(now), 0 if bad else 1])
	st['lock'] = hist
	mins = cfg.getfloat('checks', 'signal_minutes')
	recent = [h for h in hist if now - h[0] <= mins * 60 + 30]
	txt = f"{s['pps']:.0f} packets/s, {s['ok_pct']:.0f}% good" + (f", Viterbi {s['viterbi']:.0f}" if s['viterbi'] is not None else '')
	if bad and len(recent) >= 2 and all(h[1] == 0 for h in recent) and now - recent[0][0] >= mins * 60 - 90:
		return {'signal': (False, f'signal lost for {mins:.0f}+ minutes ({txt})')}, s
	if bad:
		return {'signal': (None, f'weak signal ({txt}), watching')}, s
	return {'signal': (True, txt)}, s


def check_resources(cfg, data):
	res = {}
	try:
		v = os.statvfs(data)
		used = 100.0 * (1 - v.f_bavail / v.f_blocks)
		lim = cfg.getfloat('checks', 'disk_percent')
		res['disk'] = (used < lim, f'imagery drive {used:.0f}% full' + ('' if used < lim else f' (alert at {lim:.0f}%)'))
	except OSError as e:
		res['disk'] = (False, f'cannot read {data}: {e.strerror}')
	try:
		mi = {}
		with open('/proc/meminfo') as f:
			for line in f:
				k, v = line.split(':', 1)
				mi[k] = int(v.split()[0])
		used = 100.0 * (1 - mi['MemAvailable'] / mi['MemTotal'])
		lim = cfg.getfloat('checks', 'memory_percent')
		res['memory'] = (used < lim, f'memory {used:.0f}% used')
	except (OSError, KeyError, ValueError):
		pass
	try:
		with open('/sys/class/thermal/thermal_zone0/temp') as f:
			t = int(f.read().strip()) / 1000
		lim = cfg.getfloat('checks', 'temp_c')
		res['temp'] = (t < lim, f'CPU {t:.0f} °C' + ('' if t < lim else f' (alert at {lim:.0f} °C)'))
	except (OSError, ValueError):
		pass
	if as_bool(cfg.get('checks', 'undervoltage')):
		try:
			out = subprocess.run(['vcgencmd', 'get_throttled'], capture_output=True, text=True, timeout=5).stdout
			bits = int(out.strip().split('=')[1], 16)
			if bits & 0x1:
				res['power'] = (False, 'Pi power supply under-voltage right now (check the power supply / cable)')
			elif bits & 0x10000:
				res['power'] = (None, 'Pi had an under-voltage since it started')
			else:
				res['power'] = (True, 'power OK')
		except (OSError, ValueError, IndexError, subprocess.SubprocessError):
			pass
	return res


def product_files(data, now):
	"""{product path: [file times]} for date folders from today and yesterday (UTC)."""
	days = {dt.datetime.fromtimestamp(now, dt.timezone.utc).strftime('%Y-%m-%d'), dt.datetime.fromtimestamp(now - 86400, dt.timezone.utc).strftime('%Y-%m-%d')}
	out = {}

	def walk(path, rel, depth):
		try:
			entries = list(os.scandir(path))
		except OSError:
			return
		for e in entries:
			if not e.is_dir(follow_symlinks=False) or e.name.startswith('.') or e.name in SKIP_DIRS:
				continue
			if DATE_DIR.match(e.name):
				if e.name not in days:
					continue
				times = out.setdefault(rel, [])
				try:
					for f in os.scandir(e.path):
						if f.is_file() and not f.name.startswith('.') and f.name.lower().endswith(('.jpg', '.png', '.jpeg')):
							times.append(f.stat().st_mtime)
				except OSError:
					pass
			elif depth < 5:
				walk(e.path, (rel + '/' if rel else '') + e.name, depth + 1)
	walk(data, '', 0)
	return {k: sorted(v) for k, v in out.items() if v}


def check_imagery(cfg, data, files, now):
	mins = cfg.getfloat('checks', 'imagery_minutes')
	if mins <= 0:
		return {}
	newest = max((v[-1] for v in files.values()), default=0)
	if not newest:
		return {'imagery': (False, f'no images found under {data} for today')}
	age = (now - newest) / 60
	return {'imagery': (age < mins, f'newest image {age:.0f} min old' + ('' if age < mins else f' (alert after {mins:.0f} min)'))}


def check_skips(cfg, data, st, now):
	"""New entries in <data>/<sat>/color-skips.json since the last look."""
	if not as_bool(cfg.get('checks', 'color_skips')):
		return []
	last = st.get('skips_seen', now - 600)
	new = []
	for root, dirs, fns in os.walk(data):
		depth = root[len(data):].count(os.sep)
		dirs[:] = [d for d in dirs if depth < 1 and not DATE_DIR.match(d)]
		if 'color-skips.json' in fns:
			try:
				with open(os.path.join(root, 'color-skips.json')) as f:
					for e in json.load(f):
						if isinstance(e, dict) and e.get('logged', 0) > last:
							new.append(e)
			except (OSError, ValueError):
				pass
	st['skips_seen'] = now
	recent = st.setdefault('skip_log', [])
	recent.extend(int(e.get('logged', now)) for e in new)
	st['skip_log'] = [t for t in recent if now - t < 3 * 3600]
	return new


def find_gaps(cfg, files, st, now):
	"""Products whose newest images are further apart than usual. A gap while the signal was
	locked is probably upstream (NOAA didn't send it); otherwise it's this station."""
	mode = cfg.get('checks', 'gaps').strip().lower()
	if mode == 'off':
		return []
	look = cfg.getfloat('checks', 'gap_hours') * 3600
	seen = st.setdefault('gaps_seen', {})
	for k in [k for k, t in seen.items() if now - t > 2 * 86400]:
		del seen[k]
	lock = st.get('lock', [])
	# products made from two bands (color, GeoColor, LUTs) are left out: goesproc skips them when
	# NOAA stamps the bands minutes apart, which isn't a station problem
	ignore = [x.strip().lower() for x in cfg.get('checks', 'gap_ignore').split(',') if x.strip()]
	out = []
	for prod, times in files.items():
		leaf = prod.rsplit('/', 1)[-1].lower()
		if any(fnmatch.fnmatchcase(leaf, pat) or fnmatch.fnmatchcase(prod.lower(), pat) for pat in ignore):
			continue
		recent = [t for t in times if now - t < 6 * 3600]
		if len(recent) < 8:
			continue
		steps = [b - a for a, b in zip(recent, recent[1:]) if b - a > 20]
		if len(steps) < 6:
			continue
		usual = statistics.median(steps)
		if usual > 3 * 3600:
			continue
		# a product with a regular longer pause in its schedule (e.g. every 30 minutes) isn't a gap:
		# allow 1.5 x the longest step that shows up often (90th percentile) over the last 6 hours
		often = sorted(steps)[int(0.9 * (len(steps) - 1))]
		limit = max(2.5 * usual, usual + 900, 1.5 * often)
		# a gap counts once the next image has arrived (a gap still open shows up as "no new imagery")
		for a, b in zip(recent, recent[1:]):
			if now - b >= look or b - a <= limit:
				continue
			key = f'{prod}@{int(a)}'
			if key in seen:
				continue
			seen[key] = now
			during = [h[1] for h in lock if a < h[0] < b]
			cause = 'unknown (no signal history)' if not during else ('upstream: the signal was locked the whole time' if all(during) else 'this station: signal was lost during the gap')
			out.append({'product': prod, 'from': a, 'to': b, 'minutes': round((b - a) / 60), 'usual': round(usual / 60), 'cause': cause})
	return out


# ------------------------------------------------------------------ messages
def send(cfg, title, body, priority='default', tags=''):
	sent = []
	n = cfg['notify']
	if n.get('ntfy_topic', '').strip():
		# JSON publishing keeps emoji and accents intact (plain HTTP headers can't carry them)
		url = n.get('ntfy_server', 'https://ntfy.sh').rstrip('/')
		doc = {'topic': n['ntfy_topic'].strip(), 'title': title, 'message': body,
			'priority': {'min': 1, 'low': 2, 'default': 3, 'high': 4, 'urgent': 5}.get(priority, 3), 'tags': [t for t in tags.split(',') if t]}
		h = {'Content-Type': 'application/json'}
		if n.get('ntfy_token', '').strip():
			h['Authorization'] = 'Bearer ' + n['ntfy_token'].strip()
		try:
			urllib.request.urlopen(urllib.request.Request(url, data=json.dumps(doc).encode('utf-8'), headers=h, method='POST'), timeout=15).read()
			sent.append('ntfy')
		except urllib.error.HTTPError as e:
			log(f'ntfy failed: {e} - {e.read().decode("utf-8", "replace")[:200]}')
		except Exception as e:
			log(f'ntfy failed: {e}')
	if n.get('email_to', '').strip():
		m = EmailMessage()
		m['Subject'] = title
		m['From'] = formataddr(('Watson, station watchdog', n.get('email_from', '').strip() or n.get('smtp_user', '').strip()))
		m['To'] = n['email_to'].strip()
		m.set_content(body)
		try:
			port = int(n.get('smtp_port', 587))
			ctx = ssl.create_default_context()
			if port == 465:
				srv = smtplib.SMTP_SSL(n['smtp_server'], port, timeout=20, context=ctx)
			else:
				srv = smtplib.SMTP(n['smtp_server'], port, timeout=20)
				srv.starttls(context=ctx)
			if n.get('smtp_user', '').strip():
				srv.login(n['smtp_user'].strip(), n.get('smtp_password', '').replace(' ', ''))
			srv.send_message(m)
			srv.quit()
			sent.append('email')
		except smtplib.SMTPAuthenticationError as e:
			log(f'email failed: Gmail refused the login ({e.smtp_code}). Check smtp_user and the app password (python3 watchdog.py --set-password).')
		except smtplib.SMTPServerDisconnected as e:
			log(f'email failed: the mail server hung up ({e}). With Gmail this usually means the app password is wrong; set it again with: python3 watchdog.py --set-password')
		except Exception as e:
			log(f'email failed: {e}')
	return sent


def log(msg):
	print(msg, flush=True)


def label(key):
	return {'signal': 'Signal', 'disk': 'Disk', 'memory': 'Memory', 'temp': 'Temperature', 'power': 'Power',
		'imagery': 'Imagery'}.get(key, key.split(':', 1)[-1])


def fmt_time(t):
	return dt.datetime.fromtimestamp(t).strftime('%H:%M')


def fmt_utc(t):
	return dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime('%H:%M UTC')


# ------------------------------------------------------------------ one round
def run_checks(cfg, st, now):
	data = cfg.get('station', 'data').rstrip('/')
	res = {}
	res.update(check_processes(cfg, st, now))
	sig, stats = check_signal(cfg, st, now)
	res.update(sig)
	res.update(check_resources(cfg, data))
	files = product_files(data, now)
	res.update(check_imagery(cfg, data, files, now))
	skips = check_skips(cfg, data, st, now)
	gaps = find_gaps(cfg, files, st, now)
	return res, skips, gaps, stats


def round_once(cfg, st, now, quiet=False):
	name = cfg.get('station', 'name')
	res, skips, gaps, stats = run_checks(cfg, st, now)
	checks = st.setdefault('checks', {})
	events = st.setdefault('events', [])
	remind = cfg.getfloat('notify', 'remind_hours') * 3600
	problems, recovered, reminders = [], [], []

	for key, (good, msg) in res.items():
		c = checks.setdefault(key, {'ok': True, 'since': now, 'bad': 0})
		c['msg'] = msg
		if good is None:              # undecided (e.g. weak signal for a minute): keep the current state
			continue
		if not good:
			c['bad'] += 1
			if c['ok'] and c['bad'] >= 2:          # two rounds in a row, so one bad reading doesn't alert
				c.update(ok=False, since=now, told=now)
				problems.append(msg)
			elif not c['ok'] and remind and now - c.get('told', now) >= remind:
				c['told'] = now
				reminders.append(f'{msg} (since {fmt_time(c["since"])})')
		else:
			if not c['ok']:
				recovered.append(f'{label(key)}: {msg} (was down {round((now - c["since"]) / 60)} min)')
				c.update(ok=True, since=now)
			c['bad'] = 0
	for k in [k for k in checks if k not in res]:
		del checks[k]

	msgs = []
	if problems:
		msgs.append((f'⚠️ {name}: ' + problems[0] if len(problems) == 1 else f'⚠️ {name}: {len(problems)} problems',
			'\n'.join('• ' + p for p in problems), 'high', 'warning'))
	if reminders:
		msgs.append((f'⏰ {name}: still a problem', '\n'.join('• ' + p for p in reminders), 'default', 'hourglass'))
	if recovered:
		msgs.append((f'✅ {name}: back to normal', '\n'.join('• ' + p for p in recovered), 'default', 'white_check_mark'))

	if skips:
		st.setdefault('skip_told', 0)
		lines = []
		for e in skips[:8]:
			lines.append(f"• {e.get('satellite', '')} {e.get('region', '')}: {e.get('a', '')} {e.get('a_time', '')} vs {e.get('b', '')} {e.get('b_time', '')}"
				f" ({e.get('diff_seconds', 0)} s apart) - skipped {', '.join(e.get('products', [])) or 'color images'}")
		repeat = len(st.get('skip_log', []))
		if repeat >= 3 or now - st['skip_told'] > 3 * 3600:
			st['skip_told'] = now
			msgs.append((f'🎨 {name}: color images skipped' + (f' ({repeat} in 3 h)' if repeat >= 3 else ''),
				'goesproc dropped color images because band 2 and band 13 had different scan times:\n' + '\n'.join(lines), 'low', 'art'))
		events.append({'t': int(now), 'kind': 'skip', 'msg': f'{len(skips)} color image(s) skipped'})

	signal_bad = not checks.get('signal', {}).get('ok', True) or not checks.get('imagery', {}).get('ok', True)
	if gaps:
		for g in gaps:
			events.append({'t': int(now), 'kind': 'gap', 'msg': f"{g['product']}: no images {fmt_utc(g['from'])}–{fmt_utc(g['to'])} ({g['minutes']} min, usually {g['usual']}); {g['cause']}"})
		# only gaps that began after the watchdog started (older ones have no signal history to judge them by)
		gaps = [g for g in gaps if g['from'] >= st.get('started', 0)]
		if gaps and cfg.get('checks', 'gaps').strip().lower() == 'notify' and not signal_bad and now - st.get('gap_told', 0) > 1800:
			st['gap_told'] = now
			msgs.append((f'🕳️ {name}: gap in imagery',
				'\n'.join(f"• {g['product']}: {fmt_utc(g['from'])}–{fmt_utc(g['to'])} ({g['minutes']} min, usually every {g['usual']}) - {g['cause']}" for g in gaps[:10]),
				'low', 'hole'))

	# daily "all good"
	daily = cfg.get('notify', 'daily_summary').strip()
	if daily and re.match(r'^\d{1,2}:\d{2}$', daily):
		today = dt.date.fromtimestamp(now).isoformat()
		hh, mm = map(int, daily.split(':'))
		if st.get('daily_sent') != today and dt.datetime.fromtimestamp(now).time() >= dt.time(hh, mm):
			st['daily_sent'] = today
			bad = [c['msg'] for c in checks.values() if not c['ok']]
			day = [e for e in events if now - e['t'] < 86400]
			body = ('All checks OK.' if not bad else 'Problems now:\n' + '\n'.join('• ' + b for b in bad)) + '\n\n' + \
				'\n'.join(f'{k}: {c["msg"]}' for k, c in sorted(checks.items())) + \
				f"\n\nLast 24 h: {sum(1 for e in day if e['kind'] == 'problem')} problems, {sum(1 for e in day if e['kind'] == 'gap')} gaps, {sum(1 for e in day if e['kind'] == 'skip')} color skip notes."
			msgs.append((f'🐕 {name}: Watson\'s daily report' + (' - all good' if not bad else ''), body, 'min', 'dog'))

	for p in problems:
		events.append({'t': int(now), 'kind': 'problem', 'msg': p})
	for r in recovered:
		events.append({'t': int(now), 'kind': 'recovered', 'msg': r})
	st['events'] = [e for e in events if now - e['t'] < 7 * 86400][-200:]

	# messages that couldn't be sent (no internet, wrong password...) wait in an outbox and are
	# tried again each round for a day, so a problem is never reported only into the void
	box = [m for m in st.get('outbox', []) if now - m[4] < 86400]
	for title, body, pri, tags in msgs:
		log(f'{title}\n{body}')
		box.append([title, body, pri, tags, int(now)])
	if not quiet:
		left = []
		for m in box:
			late = '' if now - m[4] < 120 else f'(from {fmt_time(m[4])}, delayed: it could not be sent then)\n'
			if not send(cfg, m[0], late + m[1], m[2], m[3]):
				left.append(m)
		box = left
	st['outbox'] = box[-30:]

	write_status(cfg, st, now, stats)
	return res, skips, gaps


def write_status(cfg, st, now, stats):
	data = cfg.get('station', 'data').rstrip('/')
	doc = {'time': int(now), 'station': cfg.get('station', 'name'), 'host': socket.gethostname(),
		'ok': all(c['ok'] for c in st.get('checks', {}).values()),
		'checks': {k: {'ok': c['ok'], 'msg': c.get('msg', ''), 'since': int(c['since'])} for k, c in st.get('checks', {}).items()},
		'signal': stats, 'events': st.get('events', [])[-50:][::-1]}
	tmp = os.path.join(data, '.watchdog.json.tmp')
	try:
		with open(tmp, 'w') as f:
			json.dump(doc, f, indent=1)
		os.replace(tmp, os.path.join(data, 'watchdog.json'))
	except OSError as e:
		log(f'cannot write {data}/watchdog.json: {e}')


def set_password(path):
	"""Ask for the app password without showing it, and save it in place (keeps the file's owner and mode)."""
	try:
		with open(path) as f:
			text = f.read()
	except OSError as e:
		return f'cannot read {path}: {e.strerror}'
	print('Paste or type the 16-character Gmail app password, shown by Google as 4 groups of 4 (it will not show). Spaces are fine.')
	for _ in range(3):
		pw = getpass.getpass('App password: ').replace(' ', '').strip()
		if re.fullmatch(r'[A-Za-z0-9]{16}', pw):
			break
		print(f'That was {len(pw)} characters; a Gmail app password is 16 characters. Try again.' if pw else 'Nothing typed.')
	else:
		if not pw or input('Save it anyway (not a Gmail app password)? yes/no: ').strip().lower() not in ('y', 'yes'):
			return 'not saved'
	if re.search(r'(?m)^smtp_password\s*=.*$', text):
		text = re.sub(r'(?m)^(smtp_password\s*=).*$', lambda m: m.group(1) + ' ' + pw, text, count=1)
	else:
		text = re.sub(r'(?m)^\[notify\]\s*$', lambda m: m.group(0) + '\nsmtp_password = ' + pw, text, count=1)
	try:
		with open(path, 'w') as f:
			f.write(text)
	except OSError as e:
		return f'cannot write {path}: {e.strerror} (run it as the user that owns the file)'
	print('Saved. Now try:  python3 ' + os.path.abspath(sys.argv[0]) + ' --test')
	return 0


def load_state():
	try:
		with open(STATE) as f:
			return json.load(f)
	except (OSError, ValueError):
		return {}


def save_state(st):
	os.makedirs(os.path.dirname(STATE), exist_ok=True)
	tmp = STATE + '.tmp'
	with open(tmp, 'w') as f:
		json.dump(st, f)
	os.replace(tmp, STATE)


def main():
	global STATE
	ap = argparse.ArgumentParser(description='Watson, the ground station watchdog')
	ap.add_argument('--config', default=CONFIG)
	ap.add_argument('--state', default=STATE)
	ap.add_argument('--test', action='store_true', help='send a test message and exit')
	ap.add_argument('--set-password', action='store_true', help='type the email (Gmail app) password and save it in the settings file')
	ap.add_argument('--once', action='store_true', help='run the checks once, print them, send nothing')
	a = ap.parse_args()
	STATE = a.state
	if a.set_password:
		sys.exit(set_password(a.config))
	cfg = load_config(a.config)
	name = cfg.get('station', 'name')

	if a.test:
		sent = send(cfg, f'🐕 {name}: Woof! Test from Watson', f'Watson, the watchdog for {name} (on {socket.gethostname()}), checking in. If you can read this, his alerts will reach you.', 'default', 'dog')
		n = cfg['notify']
		if sent:
			print('sent by: ' + ', '.join(sent))
		elif not n.get('ntfy_topic', '').strip() and not n.get('email_to', '').strip():
			print('nothing sent: set ntfy_topic and/or email_to in ' + a.config)
		else:
			print('nothing sent: see the error above')
		sys.exit(0 if sent else 1)

	if a.once:
		st = {}
		res, skips, gaps, stats = run_checks(cfg, st, time.time())
		for k, (good, msg) in sorted(res.items()):
			print(f"{'OK  ' if good else ('??  ' if good is None else 'BAD ')} {k:14} {msg}")
		print(f'color skips (last 10 min): {len(skips)}')
		for g in gaps:
			print(f"gap: {g['product']} {fmt_utc(g['from'])}-{fmt_utc(g['to'])} ({g['minutes']} min, usually {g['usual']}) - {g['cause']}")
		return

	st = load_state()
	st.setdefault('started', int(time.time()))
	if len(st) == 1:
		st['outbox'] = [[f'🐕 {name}: Watson is on duty', 'Watson, the station watchdog, is now checking this station every minute and will bark (email) if anything goes wrong.', 'min', 'dog', int(time.time())]]
	interval = max(20, cfg.getint('checks', 'interval'))
	log(f'Watson on duty for {name}: checking every {interval} s')
	while True:
		t0 = time.time()
		try:
			round_once(cfg, st, t0)
			save_state(st)
		except Exception as e:      # never die: a dead watchdog is worse than a missed check
			log(f'check round failed: {e!r}')
		time.sleep(max(5, interval - (time.time() - t0)))


if __name__ == '__main__':
	main()
