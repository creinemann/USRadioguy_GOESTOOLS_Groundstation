<?php
/*
 * Earth Lab web app manifest (Nov 2026): lets phones and computers install
 * the Lab as its own app, separate from the classic site's app.
 * Icons: icons/ (the USRadioguy globe; replace them to use your own).
 */
require_once dirname(__DIR__) . '/station.php';
$station = stationPublic();
$name = trim((string)$station['name']) ?: 'Ground Station';
$base = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'])), '/') . '/';   // e.g. /lab/
header('Content-Type: application/manifest+json; charset=utf-8');
header('Cache-Control: no-cache');
echo json_encode([
	'id'               => $base,
	'name'             => $name . ' Earth Lab',
	'short_name'       => 'Earth Lab',
	'description'      => 'Live satellite imagery, weather and space weather from ' . $name . '.',
	'start_url'        => $base,
	'scope'            => $base,
	'display'          => 'standalone',
	'orientation'      => 'any',
	'theme_color'      => '#070A14',
	'background_color' => '#070A14',
	'icons'            => [
		['src' => 'icons/lab-icon-192.png', 'sizes' => '192x192', 'type' => 'image/png', 'purpose' => 'any'],
		['src' => 'icons/lab-icon-512.png', 'sizes' => '512x512', 'type' => 'image/png', 'purpose' => 'any'],
		['src' => 'icons/lab-icon-maskable-512.png', 'sizes' => '512x512', 'type' => 'image/png', 'purpose' => 'maskable'],
	],
], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
