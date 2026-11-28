<?php
/* credits.php - the "Contributors and beta testers" list for the Credits page,
   read from credits.ini so it can be updated without touching code. */
header('Content-Type: application/json');
$ini = @parse_ini_file(__DIR__ . '/credits.ini', true, INI_SCANNER_RAW) ?: [];
$people = [];
foreach ($ini as $name => $p) {
	if (!is_array($p)) continue;
	$people[] = ['name' => strip_tags($name), 'by' => strip_tags($p['call'] ?? ''), 'text' => strip_tags($p['thanks'] ?? ''),
		'link' => preg_match('#^https?://#', $p['link'] ?? '') ? $p['link'] : ''];
}
echo json_encode(['people' => $people]);
