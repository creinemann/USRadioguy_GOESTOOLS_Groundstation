<?php
/*
 * dcs.php - GOES DCS (Data Collection System) data for the Earth Lab DCS page
 * (USRadioguy, November 2026; GPL v3 like the rest of this site).
 *
 * goesproc's "dcs" handler saves the platforms you choose into a folder:
 *   messages/YYYY-MM-DD.jsonl   one JSON object per platform report
 *   heard.json                  every platform heard in the last 48 hours
 *   status.json                 goesproc counters
 *   platforms.json              the NWS HADS platform list (dcs-platforms.py --update)
 *   dcs-settings.json           area + measurements chosen on this page
 *   dcs-platforms.txt           the address list goesproc reads
 *
 *   dcs.php?a=status                           overview, settings, counters
 *   dcs.php?a=preview&...settings as JSON...   platforms a choice would select
 *   dcs.php?a=watching                         chosen platforms with their latest report
 *   dcs.php?a=platform&addr=XXXXXXXX&days=3    one platform's reports
 *   dcs.php?a=save   (POST, JSON body)         save settings, rebuild the list
 *
 * The folder comes from [dcs] dir in config/station.ini. Saving is only allowed
 * from the local network ([dcs] edit = "lan"), never through a proxy or tunnel.
 */
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

if (is_file(__DIR__ . '/station.php')) {
	require_once __DIR__ . '/station.php';
	$cfg = stationSettings()['dcs'];
} else {
	// sites without station.php: set the DCS folder here
	$cfg = ['dir' => '', 'edit' => 'lan', 'center' => ''];
}
$DIR = rtrim((string)$cfg['dir'], '/\\');

function out($v, $code = 200) { http_response_code($code); echo json_encode($v, JSON_UNESCAPED_SLASHES); exit; }
function readJson($file) { if (!is_file($file)) return null; $j = json_decode(file_get_contents($file), true); return is_array($j) ? $j : null; }

// Groups of SHEF codes, same as scripts/dcs-platforms.py
$MEASURE = [
	'river'     => ['River / stream level and flow', ['HG', 'HT', 'HR', 'QR', 'QT', 'HM']],
	'lake'      => ['Lake / reservoir level',        ['HP', 'HL', 'LS']],
	'rain'      => ['Rain / precipitation',          ['PC', 'PP', 'PN', 'PR']],
	'airtemp'   => ['Air temperature',               ['TA', 'TX', 'TN']],
	'watertemp' => ['Water temperature',             ['TW']],
	'wind'      => ['Wind',                          ['US', 'UD', 'UG', 'UP', 'UR']],
	'humidity'  => ['Humidity / dew point',          ['XR', 'TD']],
	'pressure'  => ['Air pressure',                  ['PA', 'PL']],
	'snow'      => ['Snow depth / water',            ['SD', 'SW', 'SF']],
	'soil'      => ['Soil moisture / temperature',   ['MW', 'MS', 'MV', 'TV', 'TS']],
	'solar'     => ['Solar radiation',               ['RW', 'RI', 'RS']],
	'quality'   => ['Water quality',                 ['WC', 'WP', 'WO', 'WT', 'WV']],
];

// Browser on this network? Loopback/private/Tailscale addresses, and no proxy headers
// (a tunnel or reverse proxy on this machine would otherwise look like 127.0.0.1).
function fromLan()
{
	foreach (['HTTP_X_FORWARDED_FOR', 'HTTP_X_REAL_IP', 'HTTP_CF_CONNECTING_IP', 'HTTP_FORWARDED', 'HTTP_VIA'] as $h)
		if (!empty($_SERVER[$h])) return false;
	$ip = $_SERVER['REMOTE_ADDR'] ?? '';
	if (strpos($ip, '::ffff:') === 0) $ip = substr($ip, 7);
	if ($ip === '::1' || strpos($ip, 'fe80:') === 0 || preg_match('/^f[cd][0-9a-f]{2}:/i', $ip)) return true;
	$n = ip2long($ip);
	if ($n === false) return false;
	foreach ([['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10]] as $r)
		if (($n & (-1 << (32 - $r[1]))) === ip2long($r[0])) return true;
	return false;
}
function canEdit($cfg, $DIR)
{
	if (strtolower((string)$cfg['edit']) !== 'lan' || !fromLan()) return false;
	return is_writable($DIR);
}

function km($a, $b, $c, $d)
{
	$p1 = deg2rad($a); $p2 = deg2rad($c);
	$x = sin(($p2 - $p1) / 2) ** 2 + cos($p1) * cos($p2) * sin(deg2rad($d - $b) / 2) ** 2;
	return 6371.0 * 2 * asin(min(1.0, sqrt($x)));
}

function cleanSettings($s)
{
	global $MEASURE;
	$o = ['area' => (($s['area'] ?? '') === 'states') ? 'states' : 'radius'];
	$o['lat'] = isset($s['lat']) && is_numeric($s['lat']) ? max(-90, min(90, (float)$s['lat'])) : null;
	$o['lon'] = isset($s['lon']) && is_numeric($s['lon']) ? max(-180, min(180, (float)$s['lon'])) : null;
	$o['radius_km'] = isset($s['radius_km']) && is_numeric($s['radius_km']) ? max(1, min(3000, (float)$s['radius_km'])) : 150;
	$o['states'] = [];
	foreach ((array)($s['states'] ?? []) as $st) if (preg_match('/^[A-Za-z]{2}$/', $st)) $o['states'][] = strtoupper($st);
	$o['measure'] = [];
	foreach ((array)($s['measure'] ?? []) as $m) if ($m === 'all' || isset($MEASURE[$m])) $o['measure'][] = $m;
	foreach (['add', 'remove'] as $k) {
		$o[$k] = [];
		foreach ((array)($s[$k] ?? []) as $a) if (preg_match('/^[0-9A-Fa-f]{8}$/', $a)) $o[$k][] = strtoupper($a);
		$o[$k] = array_values(array_unique($o[$k]));
	}
	// your own name and location for added platforms (optional)
	$o['custom'] = [];
	foreach ((array)($s['custom'] ?? []) as $a => $c) {
		$a = strtoupper((string)$a);
		if (!preg_match('/^[0-9A-F]{8}$/', $a) || !in_array($a, $o['add'], true) || !is_array($c)) continue;
		$name = trim(preg_replace('/[\x00-\x1f<>]/', '', (string)($c['name'] ?? '')));
		$lat = isset($c['lat']) && is_numeric($c['lat']) && abs($c['lat']) <= 90 ? round((float)$c['lat'], 5) : null;
		$lon = isset($c['lon']) && is_numeric($c['lon']) && abs($c['lon']) <= 180 ? round((float)$c['lon'], 5) : null;
		if ($name === '' && $lat === null) continue;
		$o['custom'][$a] = ['name' => mb_substr($name, 0, 60), 'lat' => $lat, 'lon' => $lon];
	}
	return $o;
}

// Write a small file safely. Windows refuses to replace a file another program
// (Syncthing, a virus scanner) has open, so try a few times and say if it failed.
function writeFile($file, $text)
{
	for ($i = 0; $i < 5; $i++) {
		$tmp = $file . '.tmp';
		if (@file_put_contents($tmp, $text, LOCK_EX) !== false) {
			if (@rename($tmp, $file)) return true;
			// rename blocked: write the file in place instead
			if (@file_put_contents($file, $text, LOCK_EX) !== false) { @unlink($tmp); return true; }
		}
		usleep(300000);
	}
	@unlink($file . '.tmp');
	return false;
}

function selectPlatforms($plats, $s)
{
	global $MEASURE;
	$codes = [];
	foreach ($s['measure'] as $m) if (isset($MEASURE[$m])) $codes = array_merge($codes, $MEASURE[$m][1]);
	$every = in_array('all', $s['measure'], true);
	$states = array_flip($s['states']);
	$out = [];
	foreach ($plats as $addr => $p) {
		if ($s['area'] === 'states') { if (!isset($states[strtoupper($p['state'])])) continue; }
		else {
			if ($s['lat'] === null || $s['lon'] === null) continue;
			if (km($s['lat'], $s['lon'], $p['lat'], $p['lon']) > $s['radius_km']) continue;
		}
		if (!$every && !array_intersect($codes, $p['pe'])) continue;
		$out[$addr] = true;
	}
	foreach ($s['add'] as $a) $out[$a] = true;
	foreach ($s['remove'] as $a) unset($out[$a]);
	$out = array_keys($out); sort($out);
	return $out;
}

function filterList($DIR)
{
	$list = [];
	$f = "$DIR/dcs-platforms.txt";
	if (!is_file($f)) return $list;
	foreach (file($f, FILE_IGNORE_NEW_LINES) as $line) {
		$line = trim(preg_replace('/#.*/', '', $line));
		if (preg_match('/^([0-9A-Fa-f]{8})\b/', $line, $m)) $list[] = strtoupper($m[1]);
	}
	return $list;
}

// Newest-first reports from the last $days daily files, optionally one platform
function reports($DIR, $days, $addr = null, $limit = 2000)
{
	$out = [];
	for ($i = 0; $i < $days && count($out) < $limit; $i++) {
		$f = "$DIR/messages/" . gmdate('Y-m-d', time() - $i * 86400) . '.jsonl';
		if (!is_file($f)) continue;
		$lines = file($f, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
		for ($k = count($lines) - 1; $k >= 0 && count($out) < $limit; $k--) {
			if ($addr && strpos($lines[$k], '"addr":"' . $addr . '"') === false) continue;
			$j = json_decode($lines[$k], true);
			if (is_array($j)) $out[] = $j;
		}
	}
	return $out;
}

function platformInfo($plats, $addr, $heard)
{
	global $CUSTOM;
	$p = $plats[$addr] ?? null;
	$h = $heard[$addr] ?? null;
	$c = $CUSTOM[$addr] ?? [];
	return ['addr' => $addr, 'id' => $p['id'] ?? '', 'name' => ($c['name'] ?? '') !== '' ? $c['name'] : ($p['name'] ?? ''), 'state' => $p['state'] ?? '',
		'owner' => $p['owner'] ?? '', 'lat' => $c['lat'] ?? $p['lat'] ?? null, 'lon' => $c['lon'] ?? $p['lon'] ?? null, 'pe' => $p['pe'] ?? [],
		'custom' => !empty($c), 'listed' => $p !== null,
		's' => $p['s'] ?? [],
		'heard' => $h ? ['n' => $h['n'], 'last' => $h['last'], 'sig' => $h['sig'], 'ch' => $h['ch']] : null];
}

$CUSTOM = [];
if ($DIR !== '' && is_file("$DIR/dcs-settings.json")) $CUSTOM = cleanSettings(readJson("$DIR/dcs-settings.json") ?: [])['custom'];

if ($DIR === '' || !is_dir($DIR)) out(['enabled' => false, 'error' => $DIR === '' ? 'DCS is not set up for this station' : 'The DCS folder is missing']);

$a = $_GET['a'] ?? 'status';

if ($a === 'status') {
	$pl = readJson("$DIR/platforms.json");
	$heard = readJson("$DIR/heard.json");
	$settings = readJson("$DIR/dcs-settings.json");
	$center = null;
	if (preg_match('/^\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*$/', (string)$cfg['center'], $m)) $center = [(float)$m[1], (float)$m[2]];
	$groups = [];
	foreach ($MEASURE as $k => $v) $groups[] = ['id' => $k, 'label' => $v[0], 'codes' => $v[1]];
	out([
		'enabled' => true,
		'editable' => canEdit($cfg, $DIR),
		'center' => $center,
		'settings' => $settings ? cleanSettings($settings) : null,
		'measure' => $groups,
		'platforms' => $pl ? ['count' => count($pl['platforms']), 'updated' => $pl['updated']] : null,
		'heard' => $heard ? ['count' => count($heard['platforms'] ?? []), 'updated' => $heard['updated'] ?? ''] : null,
		'watching' => count(filterList($DIR)),
		'status' => readJson("$DIR/status.json"),
	]);
}

if ($a === 'preview' || $a === 'save') {
	$pl = readJson("$DIR/platforms.json");
	if (!$pl) out(['error' => 'The platform list has not been downloaded yet (dcs-platforms.py --update).'], 409);
	$plats = $pl['platforms'];
	if ($a === 'save') {
		if ($_SERVER['REQUEST_METHOD'] !== 'POST') out(['error' => 'POST only'], 405);
		if (!canEdit($cfg, $DIR)) out(['error' => 'Changes can only be made from a browser on the station’s own network.'], 403);
		$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
		if ($origin && parse_url($origin, PHP_URL_HOST) !== parse_url('http://' . ($_SERVER['HTTP_HOST'] ?? ''), PHP_URL_HOST))
			out(['error' => 'Wrong origin'], 403);
		$in = json_decode(file_get_contents('php://input'), true);
		$s = cleanSettings(is_array($in) ? $in : []);
	} else {
		$s = cleanSettings(json_decode($_GET['s'] ?? '{}', true) ?: []);
	}
	$CUSTOM = $s['custom'];   // names/locations as typed, for the preview
	$chosen = selectPlatforms($plats, $s);
	if ($a === 'save') {
		if (count($chosen) > 5000) out(['error' => count($chosen) . ' platforms is too many to save - make the area smaller or pick fewer measurements.'], 400);
		if (!writeFile("$DIR/dcs-settings.json", json_encode($s, JSON_PRETTY_PRINT)))
			out(['error' => 'Could not save the settings file in the DCS folder (is another program holding it open?). Nothing was changed.'], 500);
		$CUSTOM = $s['custom'];
		$lines = ['# GOES DCS platforms goesproc saves - chosen on the Earth Lab DCS page', '# ' . gmdate('Y-m-d H:i') . ' UTC'];
		foreach ($chosen as $c) $lines[] = $c . '  ' . trim(($plats[$c]['id'] ?? '') . ' ' . ($plats[$c]['state'] ?? '') . ' ' . (($s['custom'][$c]['name'] ?? '') !== '' ? $s['custom'][$c]['name'] : ($plats[$c]['name'] ?? '')));
		if (!writeFile("$DIR/dcs-platforms.txt", implode("\n", $lines) . "\n"))
			out(['error' => 'Saved the settings, but could not update dcs-platforms.txt (is another program holding it open?). Press Save again.'], 500);
	}
	$heard = readJson("$DIR/heard.json")['platforms'] ?? [];
	$list = [];
	foreach (array_slice($chosen, 0, 1500) as $c) $list[] = platformInfo($plats, $c, $heard);
	out(['count' => count($chosen), 'saved' => $a === 'save', 'settings' => $s, 'platforms' => $list]);
}

if ($a === 'watching') {
	$pl = readJson("$DIR/platforms.json");
	$plats = $pl['platforms'] ?? [];
	$heard = readJson("$DIR/heard.json")['platforms'] ?? [];
	$latest = [];
	foreach (reports($DIR, 2, null, 20000) as $r) if (!isset($latest[$r['addr']]) && empty($r['missed'])) $latest[$r['addr']] = $r;
	$list = [];
	foreach (filterList($DIR) as $c) { $i = platformInfo($plats, $c, $heard); $i['latest'] = $latest[$c] ?? null; $list[] = $i; }
	out(['platforms' => $list]);
}

if ($a === 'platform') {
	$addr = strtoupper($_GET['addr'] ?? '');
	if (!preg_match('/^[0-9A-F]{8}$/', $addr)) out(['error' => 'bad address'], 400);
	$days = max(1, min(31, (int)($_GET['days'] ?? 3)));
	$pl = readJson("$DIR/platforms.json");
	$heard = readJson("$DIR/heard.json")['platforms'] ?? [];
	$info = platformInfo($pl['platforms'] ?? [], $addr, $heard);
	$info['watching'] = in_array($addr, filterList($DIR), true);
	$info['reports'] = reports($DIR, $days, $addr, 6000);
	$info['days'] = $days;
	$oldest = '';
	foreach (glob("$DIR/messages/*.jsonl") ?: [] as $f) { $d = basename($f, '.jsonl'); if ($oldest === '' || $d < $oldest) $oldest = $d; }
	$info['since'] = $oldest;
	out($info);
}

out(['error' => 'unknown request'], 400);
