<?php
/*
 * align.php - live goesrecv numbers for the Earth Lab "Dish alignment" page
 * (USRadioguy, November 2026; GPL v3 like the rest of this site).
 *
 *   align.php?st=east              Server-Sent Events: a fresh reading 5 times a second
 *   align.php?st=east&once=1       one reading as JSON (fallback when streaming is blocked)
 *
 * Talks nanomsg directly to goesrecv's stats publishers on the Pi (goesrecv.conf):
 *   [demodulator.stats_publisher] tcp://0.0.0.0:6001  (gain, frequency offset)
 *   [decoder.stats_publisher]     tcp://0.0.0.0:6002  (one message per packet: viterbi_errors,
 *                                                     reed_solomon_errors, ok)
 * Receiver addresses come from config/station.ini (station.php), and never reach the browser.
 */

// ---- receivers ------------------------------------------------------------
if (is_file(__DIR__ . '/station.php')) {
	require_once __DIR__ . '/station.php';
	$receivers = stationSettings()['receivers'];
} else {
	// sites without station.php: list receivers here, id => host
	$receivers = [
		// 'east' => ['host' => '192.168.1.10'],
	];
}
$DEMOD = 6001; $DECODER = 6002;
$TICK = 0.2;          // seconds between readings
$WINDOW = 1.5;        // seconds of packets each reading averages
$MAXRUN = 240;        // a stream ends after this; the browser reconnects by itself

$id = isset($_GET['st']) ? (string)$_GET['st'] : '';
if (!isset($receivers[$id])) { http_response_code(404); header('Content-Type: application/json'); echo '{"error":"unknown receiver"}'; exit; }
$host = $receivers[$id]['host'];
$once = isset($_GET['once']);

// ---- nanomsg SUB over TCP ---------------------------------------------------
// hello: "\0SP\0" + protocol 0x0021 (SUB) + 2 reserved bytes; each message is
// an 8-byte big-endian length followed by the message (one JSON object).
function nnOpen($host, $port)
{
	$s = @stream_socket_client("tcp://$host:$port", $errno, $errstr, 1.5);
	if (!$s) return null;
	stream_set_blocking($s, false);
	fwrite($s, "\x00SP\x00\x00\x21\x00\x00");
	return ['s' => $s, 'buf' => '', 'hello' => false];
}
function nnRead(&$c, &$msgs)
{
	$data = @fread($c['s'], 65536);
	if ($data === '' || $data === false) return !feof($c['s']);
	$c['buf'] .= $data;
	if (!$c['hello']) { if (strlen($c['buf']) < 8) return true; $c['buf'] = substr($c['buf'], 8); $c['hello'] = true; }
	while (strlen($c['buf']) >= 8) {
		$len = unpack('J', substr($c['buf'], 0, 8))[1];
		if ($len > 1048576) { $c['buf'] = ''; break; }
		if (strlen($c['buf']) < 8 + $len) break;
		$m = json_decode(substr($c['buf'], 8, $len), true);
		$c['buf'] = substr($c['buf'], 8 + $len);
		if (is_array($m)) $msgs[] = $m;
	}
	return true;
}

// ---- readings ---------------------------------------------------------------
$packets = [];      // [time, viterbi, rs, ok]
$demod = null;      // last demodulator message
function reading($packets, $demod, $now, $window, $connected)
{
	$recent = array_values(array_filter($packets, function ($p) use ($now, $window) { return $p[0] >= $now - $window; }));
	$n = count($recent);
	$ok = $n ? count(array_filter($recent, function ($p) { return $p[3]; })) : 0;
	$vit = array_column($recent, 1);
	$span = min($window, max(0.2, $n ? $now - $recent[0][0] : $window));
	return [
		't'       => round($now, 2),
		'online'  => $connected,
		'packets' => $n,
		'pps'     => $n ? round($n / $span, 1) : 0,
		'okPct'   => $n ? round(100 * $ok / $n, 1) : 0,
		'vit'     => $vit ? round(array_sum($vit) / count($vit), 1) : null,
		'vitMax'  => $vit ? max($vit) : null,
		'rs'      => $n ? round(array_sum(array_column($recent, 2)) / $n, 2) : null,
		'locked'  => $n > 0 && $ok / $n > 0.5,
		'gain'    => $demod['gain'] ?? null,
		'freq'    => $demod['frequency'] ?? null,
	];
}

$dec = nnOpen($host, $DECODER);
$dem = nnOpen($host, $DEMOD);
$connected = $dec !== null;

if ($once) {
	header('Content-Type: application/json; charset=utf-8');
	header('Cache-Control: no-store');
	$end = microtime(true) + 0.8;
	while (($left = $end - microtime(true)) > 0 && ($dec || $dem)) {
		$r = array_filter([$dec ? $dec['s'] : null, $dem ? $dem['s'] : null]); $w = $e = null;
		if (@stream_select($r, $w, $e, 0, (int)($left * 1e6)) < 1) continue;
		$now = microtime(true);
		if ($dec && in_array($dec['s'], $r, true)) { $m = []; nnRead($dec, $m); foreach ($m as $x) $packets[] = [$now, (float)($x['viterbi_errors'] ?? 0), max(0, (float)($x['reed_solomon_errors'] ?? 0)), !empty($x['ok'])]; }
		if ($dem && in_array($dem['s'], $r, true)) { $m = []; nnRead($dem, $m); if ($m) $demod = end($m); }
	}
	echo json_encode(reading($packets, $demod, microtime(true), 0.8, $connected));
	exit;
}

// ---- Server-Sent Events -------------------------------------------------------
@set_time_limit($MAXRUN + 20);
ignore_user_abort(false);
@ini_set('zlib.output_compression', '0');
@ini_set('output_buffering', '0');
if (function_exists('apache_setenv')) @apache_setenv('no-gzip', '1');
while (ob_get_level() > 0) @ob_end_flush();
header('Content-Type: text/event-stream; charset=utf-8');
header('Cache-Control: no-store, no-transform');
header('X-Accel-Buffering: no');
echo ':' . str_repeat(' ', 2048) . "\nretry: 1500\n\n";     // padding gets past small proxy buffers
flush();

$start = $next = microtime(true);
while (microtime(true) - $start < $MAXRUN) {
	if (!$dec) { $dec = nnOpen($host, $DECODER); $connected = $dec !== null; if (!$dec) { echo 'data: ' . json_encode(reading([], $demod, microtime(true), $WINDOW, false)) . "\n\n"; flush(); if (connection_aborted()) break; sleep(1); continue; } }
	if (!$dem) $dem = nnOpen($host, $DEMOD);
	$wait = max(0, $next - microtime(true));
	$r = array_filter([$dec['s'], $dem ? $dem['s'] : null]); $w = $e = null;
	if (@stream_select($r, $w, $e, 0, (int)($wait * 1e6)) > 0) {
		$now = microtime(true);
		if (in_array($dec['s'], $r, true)) { $m = []; if (!nnRead($dec, $m)) { fclose($dec['s']); $dec = null; } foreach ($m as $x) $packets[] = [$now, (float)($x['viterbi_errors'] ?? 0), max(0, (float)($x['reed_solomon_errors'] ?? 0)), !empty($x['ok'])]; }
		if ($dem && in_array($dem['s'], $r, true)) { $m = []; if (!nnRead($dem, $m)) { fclose($dem['s']); $dem = null; } if ($m) $demod = end($m); }
	}
	$now = microtime(true);
	if ($now >= $next) {
		$packets = array_values(array_filter($packets, function ($p) use ($now, $WINDOW) { return $p[0] >= $now - $WINDOW; }));
		echo 'data: ' . json_encode(reading($packets, $demod, $now, $WINDOW, $dec !== null)) . "\n\n";
		flush();
		if (connection_aborted()) break;
		$next += $TICK; if ($next < $now) $next = $now + $TICK;
	}
}
if ($dec) fclose($dec['s']);
if ($dem) fclose($dem['s']);
