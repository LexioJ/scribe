<?php
// The stand-in for Hugging Face in modelLoading.php. The first folder of the address says what goes wrong. Its content is invented.
declare(strict_types=1);
require __DIR__ . '/modelContent.php';
preg_match('~^/(\w+)/invented/(\w+)/resolve/v1/(.+)$~', $_SERVER['REQUEST_URI'], $m) || preg_match('~^/(cdn)/()(.+)$~', $_SERVER['REQUEST_URI'], $m);
[, $case, , $name] = $m;
file_put_contents(getenv('REQUESTS'), json_encode([$case, $name, $_SERVER['HTTP_RANGE'] ?? null]) . "\n", FILE_APPEND);
$count = count(array_filter(file(getenv('REQUESTS')), fn (string $l): bool => json_decode($l)[1] === $name && json_decode($l)[0] === $case));
if ($case === 'stuck' && $name === 'config.json') $case = 'fine';
$bytes = SIZES[$name];
$from = preg_match('~bytes=(\d+)-~', $_SERVER['HTTP_RANGE'] ?? '', $r) ? (int)$r[1] : 0;
$send = function (int $from, int $until, int $length) use ($name): void {
    header("Content-Length: $length");
    foreach (content($name, $from, $until) as $piece) { echo $piece; flush(); }
};
if ($case === 'moved') { header("Location: /cdn/$name", true, 302); echo 'moved'; exit; }
if ($case === 'gone') { http_response_code(404); echo 'not here'; exit; }
if ($case === 'busy' && $count < 3) { http_response_code(503); echo str_repeat('busy ', 100); exit; }
if ($case === 'larger') { $send(0, $bytes, $bytes); exit; } // the manifest knows a smaller one
if ($case === 'wrong') { header("Content-Length: $bytes"); echo str_repeat('x', $bytes); exit; }
if ($case === 'spoiled' && $count === 1) { header("Content-Length: $bytes"); echo str_repeat('x', intdiv($bytes, 2)); exit; }
if ($case === 'never') { header("Content-Length: $bytes"); exit; }
// Not more than 400 KB at a time, as behind a proxy with a limit
if ($case === 'drips') {
    if ($from > 0) { http_response_code(206); header(sprintf('Content-Range: bytes %d-%d/%d', $from, $bytes - 1, $bytes)); }
    $send($from, min($bytes, $from + 400_000), $bytes - $from);
    exit;
}
// A third of it, and then nothing any more
if ($case === 'stuck' && $from > 0) { http_response_code(206); header(sprintf('Content-Range: bytes %d-%d/%d', $from, $bytes - 1, $bytes)); header('Content-Length: ' . ($bytes - $from)); exit; }
if ($from > 0 && $case !== 'forgets') {
    http_response_code(206);
    header(sprintf('Content-Range: bytes %d-%d/%d', $case === 'other' ? 0 : $from, $bytes - 1, $bytes));
    $send($from, $case === 'breaks' && $count < 3 ? $from + intdiv($bytes, 3) : $bytes, $bytes - $from);
    exit;
}
// Breaks off in the middle at first
$send(0, in_array($case, ['breaks', 'forgets', 'other', 'stuck'], true) && $count === 1 ? intdiv($bytes, 3) : $bytes, $bytes);
