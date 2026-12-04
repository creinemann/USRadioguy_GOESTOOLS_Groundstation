<?php
/*
 * signal.php - live spectrum, waterfall and constellation for the Earth Lab Receivers page
 * (test, Dec 2026)
 *
 *   ?st=ID            -> one reading: {"spectrum":[dB...], "lines":[...], "const":[[i,q]...], ...}
 *   ?st=ID&stream=1   -> Server-Sent Events: ~10 spectrum lines and ~5 constellations a second
 *
 * Reads goesrecv's sample publishers over nanomsg, the same way station_stats.php reads the
 * stats publishers (receivers and their hosts come from config/station.ini):
 *   spectrum      [agc.sample_publisher]            bind = "tcp://0.0.0.0:5005"   (install.sh adds it)
 *   constellation [clock_recovery.sample_publisher] bind = "tcp://0.0.0.0:5002"   (in the stock config)
 * goesrecv only sends samples while something is subscribed, so the Pi does no extra work
 * unless the Receivers page is open. Samples arrive as 8-bit I/Q pairs.
 * Optional per receiver in station.ini: frequency = 1694100000, sample_rate = 2400000
 * (for a receiver on this machine they are read from /etc/goestools/goesrecv.conf).
 */
require_once __DIR__ . '/station.php';
$cfgAll = stationSettings();
$STATIONS = [];
foreach ($cfgAll['receivers'] as $id => $r) {
	$freq = isset($r['frequency']) ? (float)$r['frequency'] : 0; $rate = isset($r['sample_rate']) ? (float)$r['sample_rate'] : 0;
	if ((!$freq || !$rate) && in_array($r['host'], ['127.0.0.1', 'localhost', '::1'], true) && is_readable('/etc/goestools/goesrecv.conf')) {
		$conf = (string)@file_get_contents('/etc/goestools/goesrecv.conf');
		$src = preg_match('/^source\s*=\s*"(\w+)"/m', $conf, $m) ? $m[1] : 'rtlsdr';
		if (preg_match('/^\[' . preg_quote($src, '/') . '\]\s*$(.*?)(?=^\[)/ms', $conf . "\n[", $sec)) {
			if (!$freq && preg_match('/^frequency\s*=\s*([0-9.]+)/m', $sec[1], $m)) $freq = (float)$m[1];
			if (!$rate && preg_match('/^sample_rate\s*=\s*([0-9.]+)/m', $sec[1], $m)) $rate = (float)$m[1];
		}
	}
	$STATIONS[$id] = ['host' => $r['host'], 'center' => $freq ? $freq / 1e6 : null, 'rate' => $rate ?: null];
}

header('Content-Type: application/json');
header('Cache-Control: no-store');

$SPEC_PORT = 5005;
$CONST_PORT = 5002;
$N = 512;           // FFT size (spectrum points; 512 keeps the work light on a Pi)
$LINES = 4;         // waterfall lines per request
$PER = 8;           // FFTs averaged per line
$FRAMES = $LINES * $PER;
$CACHE_SEC = 0.4;   // several viewers share one reading

$st = isset($_GET['st']) ? $_GET['st'] : (string)array_key_first($STATIONS ?: ['none' => 0]);
if (!isset($STATIONS[$st])) { http_response_code(400); echo '{"error":"bad station"}'; exit; }
$S = $STATIONS[$st];

// ---- streaming mode (?stream=1): Server-Sent Events, one connection per viewer per receiver.
// Keeps the Pi connections open and pushes ~10 spectrum lines and ~5 constellations a second.
// Ends after $STREAM_SECS; the browser's EventSource reconnects by itself.
if (isset($_GET['stream'])) {
	$STREAM_SECS = 120; $LINE_EVERY = 0.1; $CONST_EVERY = 0.2; $PER_LINE = 8;
	@ini_set('zlib.output_compression', '0'); @ini_set('output_buffering', '0'); @ini_set('implicit_flush', '1');
	if (function_exists('apache_setenv')) @apache_setenv('no-gzip', '1');
	while (ob_get_level() > 0) ob_end_flush();
	header('Content-Type: text/event-stream');
	header('X-Accel-Buffering: no');
	set_time_limit($STREAM_SECS + 15);
	ignore_user_abort(false);
	$send = function ($ev, $data) { echo "event: $ev\ndata: " . json_encode($data) . "\n\n"; @flush(); return !connection_aborted(); };
	$open = function ($port) use ($S) {
		$s = @stream_socket_client("tcp://{$S['host']}:$port", $errno, $errstr, 1.0);
		if (!$s) return [null, "port $port: $errstr"];
		stream_set_blocking($s, false); fwrite($s, "\x00SP\x00\x00\x21\x00\x00");
		return [['s' => $s, 'buf' => '', 'hello' => false, 'last' => ''], null];
	};
	// pull everything waiting on a socket and keep only the newest whole message
	$pump = function (&$c) {
		while (true) {
			$d = @fread($c['s'], 1048576);
			if ($d === '' || $d === false) break;
			$c['buf'] .= $d;
			if (strlen($c['buf']) > 8388608) $c['buf'] = substr($c['buf'], -4194304);
		}
		if (!$c['hello']) { if (strlen($c['buf']) < 8) return; $c['buf'] = substr($c['buf'], 8); $c['hello'] = true; }
		while (strlen($c['buf']) >= 8) {
			$len = unpack('J', substr($c['buf'], 0, 8))[1];
			if ($len > 16777216) { $c['buf'] = ''; break; }
			if (strlen($c['buf']) < 8 + $len) break;
			$c['last'] = substr($c['buf'], 8, $len);
			$c['buf'] = substr($c['buf'], 8 + $len);
		}
	};
	list($spec, $e1) = $open($SPEC_PORT); list($cons, $e2) = $open($CONST_PORT);
	$send('info', ['center' => $S['center'], 'rate' => $S['rate'], 'n' => $N, 'errors' => array_values(array_filter([$e1, $e2]))]);
	if (!$spec && !$cons) exit;
	$cosT = []; $sinT = []; $win = [];
	for ($k = 0; $k < $N / 2; $k++) { $cosT[$k] = cos(-2 * M_PI * $k / $N); $sinT[$k] = sin(-2 * M_PI * $k / $N); }
	for ($k = 0; $k < $N; $k++) $win[$k] = 0.5 - 0.5 * cos(2 * M_PI * $k / ($N - 1));
	$t0 = microtime(true); $nextLine = $nextConst = 0;
	while (microtime(true) - $t0 < $STREAM_SECS) {
		$r = array_values(array_filter([$spec ? $spec['s'] : null, $cons ? $cons['s'] : null])); $w = $e = null;
		@stream_select($r, $w, $e, 0, 50000);
		$now = microtime(true);
		if ($spec) $pump($spec);
		if ($cons) $pump($cons);
		if ($spec && $spec['last'] !== '' && $now >= $nextLine) {
			$nextLine = $now + $LINE_EVERY;
			$frames = min($PER_LINE, intdiv(strlen($spec['last']), 2 * $N));
			$bytes = array_values(unpack('c*', substr($spec['last'], -$frames * 2 * $N)));
			$spec['last'] = '';
			$pow = array_fill(0, $N, 0.0);
			for ($f = 0; $f < $frames; $f++) {
				$re = []; $im = []; $o = $f * 2 * $N;
				for ($k = 0; $k < $N; $k++) { $re[$k] = $bytes[$o + 2 * $k] * $win[$k]; $im[$k] = $bytes[$o + 2 * $k + 1] * $win[$k]; }
				fft($re, $im, $N, $cosT, $sinT);
				for ($k = 0; $k < $N; $k++) $pow[$k] += $re[$k] * $re[$k] + $im[$k] * $im[$k];
			}
			$line = [];
			for ($k = 0; $k < $N; $k++) $line[] = round(10 * log10($pow[($k + $N / 2) % $N] / max(1, $frames) / $N + 1e-9), 1);
			if (!$send('line', $line)) break;
		}
		if ($cons && $cons['last'] !== '' && $now >= $nextConst) {
			$nextConst = $now + $CONST_EVERY;
			$b = array_values(unpack('c*', substr($cons['last'], 0, 800)));
			$cons['last'] = '';
			$pts = [];
			for ($k = 0; $k + 1 < count($b); $k += 2) $pts[] = [$b[$k], $b[$k + 1]];
			if (!$send('const', $pts)) break;
		}
	}
	exit;
}

$cache = sys_get_temp_dir() . DIRECTORY_SEPARATOR . "usrg_signal_$st.json";
if (is_file($cache) && microtime(true) - filemtime($cache) < $CACHE_SEC) { readfile($cache); exit; }

// read raw nanomsg SUB payloads until $want bytes or the time runs out
function spRead($host, $port, $want, $secs, &$err)
{
	$s = @stream_socket_client("tcp://$host:$port", $errno, $errstr, 1.0);
	if (!$s) { $err = "port $port: $errstr"; return ''; }
	stream_set_blocking($s, false);
	fwrite($s, "\x00SP\x00\x00\x21\x00\x00");            // SP header, SUB (33)
	$buf = ''; $out = ''; $hello = false; $start = microtime(true);
	while (strlen($out) < $want && ($left = $start + $secs - microtime(true)) > 0) {
		$r = [$s]; $w = $e = null;
		if (@stream_select($r, $w, $e, 0, (int)($left * 1e6)) < 1) continue;
		$d = fread($s, 262144);
		if ($d === '' || $d === false) { if (feof($s)) { $err = "port $port closed by Pi"; break; } continue; }
		$buf .= $d;
		if (!$hello) { if (strlen($buf) < 8) continue; $buf = substr($buf, 8); $hello = true; }
		while (strlen($buf) >= 8) {
			$len = unpack('J', substr($buf, 0, 8))[1];
			if ($len > 16777216) { $buf = ''; break; }
			if (strlen($buf) < 8 + $len) break;
			$out .= substr($buf, 8, $len);
			$buf = substr($buf, 8 + $len);
		}
	}
	fclose($s);
	if ($out === '' && $err === null) $err = "port $port: no samples (is the publisher in goesrecv.conf?)";
	return $out;
}

// in-place iterative radix-2 FFT
function fft(&$re, &$im, $n, $cosT, $sinT)
{
	for ($i = 1, $j = 0; $i < $n; $i++) {
		$bit = $n >> 1;
		for (; $j & $bit; $bit >>= 1) $j ^= $bit;
		$j ^= $bit;
		if ($i < $j) { $t = $re[$i]; $re[$i] = $re[$j]; $re[$j] = $t; $t = $im[$i]; $im[$i] = $im[$j]; $im[$j] = $t; }
	}
	for ($len = 2; $len <= $n; $len <<= 1) {
		$half = $len >> 1; $step = $n / $len;
		for ($i = 0; $i < $n; $i += $len) {
			for ($k = 0; $k < $half; $k++) {
				$c = $cosT[$k * $step]; $s = $sinT[$k * $step];
				$a = $i + $k; $b = $a + $half;
				$tr = $re[$b] * $c - $im[$b] * $s; $ti = $re[$b] * $s + $im[$b] * $c;
				$re[$b] = $re[$a] - $tr; $im[$b] = $im[$a] - $ti;
				$re[$a] += $tr; $im[$a] += $ti;
			}
		}
	}
}

$out = ['station' => $st, 'center' => $S['center'], 'rate' => $S['rate'], 'n' => $N, 'time' => time(), 'errors' => []];

// spectrum
$err = null;
$raw = spRead($S['host'], $SPEC_PORT, 2 * $N * $FRAMES, 1.5, $err);
if ($err) $out['errors'][] = $err;
$frames = min($FRAMES, intdiv(strlen($raw), 2 * $N));
if ($frames > 0) {
	$cosT = []; $sinT = []; $win = [];
	for ($k = 0; $k < $N / 2; $k++) { $cosT[$k] = cos(-2 * M_PI * $k / $N); $sinT[$k] = sin(-2 * M_PI * $k / $N); }
	for ($k = 0; $k < $N; $k++) $win[$k] = 0.5 - 0.5 * cos(2 * M_PI * $k / ($N - 1));
	$bytes = array_values(unpack('c*', substr($raw, 0, $frames * 2 * $N)));
	$total = array_fill(0, $N, 0.0); $lines = [];
	$per = max(1, intdiv($frames, $LINES));
	for ($l = 0; $l * $per < $frames; $l++) {
		$pow = array_fill(0, $N, 0.0); $cnt = 0;
		for ($f = $l * $per; $f < min($frames, ($l + 1) * $per); $f++, $cnt++) {
			$re = []; $im = []; $o = $f * 2 * $N;
			for ($k = 0; $k < $N; $k++) { $re[$k] = $bytes[$o + 2 * $k] * $win[$k]; $im[$k] = $bytes[$o + 2 * $k + 1] * $win[$k]; }
			fft($re, $im, $N, $cosT, $sinT);
			for ($k = 0; $k < $N; $k++) $pow[$k] += $re[$k] * $re[$k] + $im[$k] * $im[$k];
		}
		$line = [];
		for ($k = 0; $k < $N; $k++) {                     // centre the 0 Hz bin
			$i = ($k + $N / 2) % $N; $total[$i] += $pow[$i];
			$line[] = round(10 * log10($pow[$i] / $cnt / $N + 1e-9), 1);
		}
		$lines[] = $line;
	}
	$spec = [];
	for ($k = 0; $k < $N; $k++) $spec[] = round(10 * log10($total[($k + $N / 2) % $N] / $frames / $N + 1e-9), 1);
	$out['spectrum'] = $spec;
	$out['lines'] = $lines;
	$out['frames'] = $frames;
}

// constellation
$err = null;
$sym = spRead($S['host'], $CONST_PORT, 1200, 0.6, $err);
if ($err) $out['errors'][] = $err;
if ($sym !== '') {
	$b = array_values(unpack('c*', substr($sym, 0, 1200)));
	$pts = [];
	for ($k = 0; $k + 1 < count($b); $k += 2) $pts[] = [$b[$k], $b[$k + 1]];
	$out['const'] = $pts;
}

$json = json_encode($out);
@file_put_contents($cache, $json);
echo $json;
