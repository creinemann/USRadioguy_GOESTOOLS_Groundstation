<?php
/*
 * skips.php - colour images goesproc could not make (Dec 2026)
 *
 * goesproc pairs band 2 and band 13 of one scan to make false colour, GeoColor and
 * GeoFusion. When a band had to be dropped - its partner never arrived, or arrived
 * stamped with another time (NOAA's rebroadcast sometimes stamps one band minutes
 * off) - goesproc notes it in <imagery folder>/<satellite>/colour-skips.json.
 * This returns those notes for the Earth Lab, newest first:
 *   ?days=N   (default 7, at most 7)
 * The imagery folders are the [paths] in config/config.ini.
 */
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

$days = isset($_GET['days']) ? max(0.05, min(7, (float)$_GET['days'])) : 7;
$ini = @parse_ini_file(__DIR__ . '/config/config.ini', true, INI_SCANNER_RAW) ?: [];
$roots = [];
foreach (($ini['paths'] ?? []) as $p) {
	$p = rtrim(trim((string)$p, " \"'"), '/\\');
	if ($p !== '' && is_dir($p)) $roots[] = $p;
}
$seen = []; $out = []; $since = time() - $days * 86400;
foreach ($roots as $root) {
	foreach (['goes19', 'goes18', 'goes16', 'goes17', 'himawari9', 'himawari8', ''] as $sat) {
		$f = $root . ($sat !== '' ? '/' . $sat : '') . '/colour-skips.json';
		if (!is_file($f)) continue;
		$real = realpath($f) ?: $f;
		if (isset($seen[$real])) continue;
		$seen[$real] = true;
		$list = json_decode((string)@file_get_contents($f), true);
		if (!is_array($list)) continue;
		foreach ($list as $e) {
			if (!is_array($e) || ($e['logged'] ?? 0) < $since) continue;
			$out[] = [
				'logged' => (int)$e['logged'],
				'satellite' => (string)($e['satellite'] ?? $sat),
				'region' => (string)($e['region'] ?? ''),
				'kind' => (string)($e['kind'] ?? ''),
				'a' => (string)($e['a'] ?? ''), 'a_time' => (string)($e['a_time'] ?? ''),
				'b' => (string)($e['b'] ?? ''), 'b_time' => (string)($e['b_time'] ?? ''),
				'diff_seconds' => (int)($e['diff_seconds'] ?? 0),
				'products' => array_values(array_map('strval', (array)($e['products'] ?? []))),
			];
		}
	}
}
usort($out, function ($x, $y) { return $y['logged'] - $x['logged']; });
echo json_encode(['now' => time(), 'skips' => array_slice($out, 0, 100)]);
