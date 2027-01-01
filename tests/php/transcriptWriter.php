<?php
// Run with: php tests/php/transcriptWriter.php
declare(strict_types=1);
require __DIR__ . '/../../lib/Service/SpokenTo.php';
require __DIR__ . '/../../lib/Service/TranscriptTopics.php';
require __DIR__ . '/../../lib/Service/TranscriptWriter.php';
use OCA\Scribe\Service\TranscriptWriter;

$failed = 0;
function check(string $name, mixed $expected, mixed $actual): void {
    global $failed;
    if ($expected === $actual) { echo "ok   $name\n"; return; }
    $failed++;
    echo "FAIL $name\n  expected: " . var_export($expected, true) . "\n  actual:   " . var_export($actual, true) . "\n";
}
$w = new TranscriptWriter();
$voice = fn (int $n): string => "Person $n";
$seg = fn (float $start, float $end, string $text, ?string $speaker = null): array => compact('start', 'end', 'text', 'speaker');

$srt = "1\r\n00:00:01,500 --> 00:00:03,000\r\nHallo\r\nzusammen.\r\n\r\n2\r\n01:00:04,000 --> 01:00:05,250\r\nJa.\r\n";
check('SRT', [$seg(1.5, 3.0, 'Hallo zusammen.'), $seg(3604.0, 3605.25, 'Ja.')], $w->parseSubtitles($srt));
check('WebVTT without hours', [$seg(1.5, 3.0, 'Hallo.')], $w->parseSubtitles("WEBVTT\n\n00:01.500 --> 00:03.000 align:start\nHallo.\n"));
check('voices in subtitles', [$seg(1.0, 2.0, 'Hallo.', 'SPEAKER_01'), $seg(2.0, 3.0, 'Guten Tag.', 'Anna'), $seg(3.0, 4.0, '[Musik]')], $w->parseSubtitles(
    "1\n00:00:01,000 --> 00:00:02,000\n[SPEAKER_01] Hallo.\n\n2\n00:00:02,000 --> 00:00:03,000\n<v Anna>Guten Tag.</v>\n\n3\n00:00:03,000 --> 00:00:04,000\n[Musik]\n"));
check('no subtitles', [], $w->parseSubtitles('Error'));
check('response without times', null, $w->parseResponse(['text' => 'Hallo']));
check('response skips empty text', [$seg(0.0, 1.0, 'Hallo', 'A')], $w->parseResponse(['segments' => [
    ['start' => 0, 'end' => 1, 'text' => " Hallo\0 ", 'speaker' => 'A'], ['start' => 1, 'end' => 2, 'text' => ' ']]]));

$word = fn (string $word, float $start): array => ['word' => $word, 'start' => $start, 'end' => $start + 0.5];
$block = ['segments' => [['start' => 0, 'end' => 9, 'text' => 'Alles in einem Block']], 'words' => [
    $word(' Guten', 0), $word('Morgen.', 0.6), $word('Hallo', 1.2), $word('Anna', 5), $word('was?', 5.6)]];
check('sentences from words', [$seg(0.0, 1.1, 'Guten Morgen.'), $seg(1.2, 1.7, 'Hallo'), $seg(5.0, 6.1, 'Anna was?')], $w->parseResponse($block));
check('broken words fall back', 'Alles in einem Block', $w->parseResponse(['words' => [['word' => 'x']]] + $block)[0]['text']);

$two = [$seg(0, 4, 'Guten Morgen zusammen.', 'x'), $seg(5, 6, 'Hallo Anna.', 'y'), $seg(6, 9, 'Fangen wir an.', 'x')];
$names = fn (array $s): array => array_column($s, 'name');
check('chosen people win', ['@Anna', 'Ben', 'Ben'], $names($w->assignNames($two, [['from' => 4.5, 'name' => 'Ben'], ['from' => 0, 'name' => '@Anna']], $voice)));
check('voices if nobody was chosen', ['Person 1', 'Person 2', 'Person 1'], $names($w->assignNames($two, [['from' => 0, 'name' => '@Anna']], $voice)));
check('text without a voice stays with the last one', ['Person 1', 'Person 2', 'Person 2'], $names($w->assignNames([$seg(0, 1, 'a', 'X'), $seg(1, 2, 'b', 'Y'), $seg(2, 3, 'c')], [], $voice)));
check('a single yes is no person', ['Person 1', 'Person 1', 'Person 2'], $names($w->assignNames([$seg(0, 90, 'a', 'X'), $seg(90, 91, 'Ja.', 'Z'), $seg(91, 99, 'b', 'Y')], [], $voice)));
check('one voice keeps the name', ['@Anna'], $names($w->assignNames([$two[0]], [['from' => 0, 'name' => '@Anna']], $voice)));
// People who are added, and how far somebody has clicked along
$talk = []; // eight minutes, every ten seconds the next of three voices
foreach (range(0, 47) as $i) $talk[] = $seg($i * 10, $i * 10 + 9, 'Text.', 'V' . $i % 3);
$who = ['@Anna', 'Ben', 'Eva'];
$turn = fn (float $from, string $name, string $kind): array => compact('from', 'name', 'kind');
$added = [$turn(0, '@Anna', 'added'), $turn(3, 'Ben', 'added'), $turn(6, 'Eva', 'added')];
$clicks = fn (int $until, int $every = 0): array => array_values(array_filter(array_map(fn (int $i): ?array => $i < $until && (!$every || $i % $every) ? $turn($i * 10 + 1.5, $who[$i % 3], 'clicked') : null, range(0, 47))));
$voicesOnly = array_map(fn (int $i): string => 'Person ' . ($i % 3 + 1), range(0, 47));
check('who is only added does not speak', $voicesOnly, $names($w->assignNames($talk, $added, $voice)));
check('… also if somebody goes back to themselves', $voicesOnly, $names($w->assignNames($talk, [...$added, $turn(9, '@Anna', 'clicked')], $voice)));
check('somebody has clicked along, late', array_map(fn (int $i): string => $who[$i % 3], range(1, 47)), array_slice($names($w->assignNames($talk, [...$added, ...$clicks(48)], $voice)), 1));
check('… and has forgotten every sixth', 0, count(array_filter($names($w->assignNames($talk, [...$added, ...$clicks(48, 6)], $voice)), fn (string $name): bool => str_starts_with($name, 'Person'))));
check('… or has stopped after two minutes', $voicesOnly, $names($w->assignNames($talk, [...$added, ...$clicks(12)], $voice)));
check('… or in the middle', $voicesOnly, $names($w->assignNames($talk, [...$added, ...$clicks(24)], $voice)));
check('the service hears one voice: the names stay', ['Eva'], array_values(array_unique($names($w->assignNames(array_map(fn (array $s): array => [...$s, 'speaker' => 'V0'], array_slice($talk, 1)), $added, $voice)))));
$given = $names($w->assignNames($talk, [...$added, $turn(9, '@Anna', 'clicked'), $turn(20, 'Eva', 'given'), $turn(30, '@Anna', 'clicked')], $voice));
// Five people, and the service mixes two voices among all of them
$five = ['@Anna', 'Ben', 'Eva', 'Cem', 'Dora'];
$mixed = array_map(fn (int $i): array => $seg($i * 10, $i * 10 + 9, 'Text.', 'V' . (int)($i % 7 < 3)), range(0, 59));
$addedFive = array_map(fn (int $i): array => $turn($i / 2, $five[$i], 'added'), range(0, 4));
// Seven clicks are less than half of the changes, so only the number of people counts
$clicksFor = fn (int $people, int $every = 50): array => array_map(fn (int $i): array => $turn($i * $every + 1.5, $five[$i % $people], 'clicked'), range(0, 6));
$hasVoices = fn (array $turns): bool => str_starts_with($names($w->assignNames($mixed, $turns, $voice))[0], 'Person');
check('clicked for twice as many people as there are voices: the names stay', false, $hasVoices([...$addedFive, ...$clicksFor(4)]));
check('… not if somebody has stopped clicking before the middle', true, $hasVoices([...$addedFive, ...$clicksFor(5, 10)]));
check('… not for fewer, also if more were added', true, $hasVoices([...$addedFive, ...$clicksFor(3)]));
check('… and whoever was clicked while nobody said anything does not count', true, $hasVoices([...$addedFive, ...$clicksFor(3), $turn(50.5, 'Cem', 'clicked')]));
check('a section given by hand keeps its name, and nobody guesses the rest of that voice', ['Person 1', 'Person 2', 'Eva', 'Person 1', 'Person 2', 'Person 3'], array_slice($given, 0, 6));
$two = array_map(fn (int $i): array => $seg($i * 5, $i * 5 + 4.7, 'Text.', $i < 60 ? 'A' : 'B'), range(0, 119));
check('two people with one change of five minutes each', ['@Anna', 'Ben'], array_values(array_unique($names($w->assignNames($two, [$turn(0, '@Anna', 'added'), $turn(20, 'Ben', 'added'), $turn(22, '@Anna', 'clicked'), $turn(302, 'Ben', 'clicked')], $voice)))));
check('what a server has heard during the recording counts', ['Person 1', 'Ben'], array_slice($names($w->assignNames($talk, [$turn(0, 'Person 1', 'heard'), $turn(10, 'Ben', 'heard')], $voice)), 0, 2));
$two = [$seg(0, 4, 'Guten Morgen zusammen.', 'x'), $seg(5, 6, 'Hallo Anna.', 'y'), $seg(6, 9, 'Fangen wir an.', 'x')];
check('nobody at all', ['Person 1'], $names($w->assignNames([$seg(0, 1, 'Hallo')], [], $voice)));

$word = fn (float $start, float $end, string $word): array => compact('start', 'end', 'word');
check('voices named only per segment', [$seg(0.0, 1.0, 'Wer macht das?', 'S0'), $seg(1.1, 1.5, 'Ich', 'S1'), $seg(1.6, 2.0, 'gut', 'S0')], $w->parseResponse([
    'segments' => [['start' => 0, 'end' => 1, 'text' => 'Wer macht das?', 'speaker' => 'S0'], ['start' => 1.05, 'end' => 1.55, 'text' => 'Ich', 'speaker' => 'S1'], ['start' => 1.56, 'end' => 2, 'text' => 'gut', 'speaker' => 'S0']],
    'words' => [$word(0, 0.3, 'Wer'), $word(0.3, 0.6, 'macht'), $word(0.6, 1, 'das?'), $word(1.1, 1.5, 'Ich'), $word(1.6, 2, 'gut')]]));

check('word with a hyphen', 'Ein Spoiler-Alarm - ja.', $w->parseResponse(['segments' => [], 'words' => [
    $word(0, 0.1, 'Ein'), $word(0.1, 0.4, 'Spoiler'), $word(2.4, 2.8, '-Alarm'), $word(2.8, 2.9, '-'), $word(2.9, 3, 'ja.')]])[0]['text']);
// A real answer of a Whisper server (invented text, artificial voice): it has cut the spaces from the words, but the text of the segments has them
$told = 'Der Umbau kostet 48.000 Euro, dazu kommen 1.250,50 Euro. Wir treffen uns um 9.30 Uhr, nicht um 9, und um 20:30 Uhr. Es sind 3,5 Prozent. Das steht in § 5. 12 Leute schicken die E-Mail. Es waren 15% mehr als 2025. 30 Plätze sind frei. Ruf 0664 123 an.';
$cut = explode('|', 'Der|Umbau|kostet|48|.000|Euro,|dazu|kommen|1|.250|,50|Euro.|Wir|treffen|uns|um|9|.30|Uhr,|nicht|um|9,|und|um|20|:30|Uhr.|Es|sind|3|,5|Prozent.|Das|steht|in|§|5.|12|Leute|schicken|die|E|-Mail.|Es|waren|15|%|mehr|als|2025.|30|Plätze|sind|frei.|Ruf|0664|123|an.');
$timed = fn (array $words): array => array_map(fn (string $text, int $i): array => ['word' => $text, 'start' => $i * 0.3, 'end' => $i * 0.3 + 0.3], $words, array_keys($words));
$read = fn (array $words, string ...$texts): string => implode(' ', array_column($w->parseResponse(['words' => $timed($words), 'segments' => array_map(fn (string $text): array => ['start' => 0, 'end' => 99, 'text' => $text], $texts)]), 'text'));
check('numbers are whole, as in the text of the segments', $told, $read($cut, $told));
check('… also without that text, only not certain signs keep their space', str_replace('15%', '15 %', $told), $read($cut));
check('… and in several segments', $told, $read($cut, ' Der Umbau kostet 48.000 Euro, dazu kommen 1.250,50 Euro.', ...array_map(fn ($text) => " $text", array_slice(preg_split('/(?<=Euro\.) |(?<=Uhr\.) /', $told), 1))));
check('… and if the words keep their spaces', $told, $read(array_map(fn (string $text): string => preg_match('/^[.,:%-]/', $text) ? $text : " $text", $cut)));
foreach ([
    ['It costs $1,250.00, and we don\'t meet at 9:30.', 'It|costs|$1|,250|.00,|and|we|don|\'t|meet|at|9|:30.'],
    ['Um 9, dann um 3. Das z.B. geht.', 'Um|9|,|dann|um|3|.|Das|z|.B.|geht.'],
    ['Punkt 1. 2. und 3. sind offen.', 'Punkt|1.|2.|und|3.|sind|offen.'],
    ['Es hat -5 Grad, mit .NET und "so" (ja) – nein.', 'Es|hat|-5|Grad,|mit|.NET|und|"so"|(ja)|–|nein.'],
    ['Peter und/oder R&D, 80 km/h.', 'Peter|und|/oder|R|&D,|80|km|/h.'],
] as [$text, $words]) {
    check("as in the text: $text", $text, $read(explode('|', $words), $text));
}
foreach ([
    ['It costs $1,250.00, and we don\'t meet at 9:30.', 'It|costs|$1|,250|.00,|and|we|don|\'t|meet|at|9|:30.'],
    ['Um 9, dann um 3. Punkt 1. 2. und 3. sind offen.', 'Um|9|,|dann|um|3|.|Punkt|1.|2.|und|3.|sind|offen.'],
    ['Es waren 2025. 30 Leute mit .NET – nein.', 'Es|waren|2025.|30|Leute|mit|.NET|–|nein.'],
] as [$text, $words]) {
    check("without a text: $text", $text, $read(explode('|', $words)));
}
// Languages without spaces: Whisper cuts them into words all the same
$zh = ['我们今天开会。大家都到了吗？好的，用 Scribe 开始', '我们|今天|开会。|大家|都|到|了|吗？|好的，|用|Scribe|开始'];
check('Chinese has no spaces between words', $zh[0], $w->write(array_map(fn (array $s): array => $s + ['name' => 'A'], $w->parseResponse(['words' => $timed(explode('|', $zh[1])), 'segments' => [['start' => 0, 'end' => 9, 'text' => $zh[0]]]])), false));
check('… and its sentences end all the same', ['我们今天开会。', '大家都到了吗？', '好的，用 Scribe 开始'], array_column($w->parseResponse(['words' => $timed(explode('|', $zh[1])), 'segments' => [['start' => 0, 'end' => 9, 'text' => $zh[0]]]]), 'text'));
check('… also with a border between two segments, and without a text', ['我们今天开会', '我们今天开会'], [$read(['我们', '今天', '开会'], '我们', '今天开会'), $read(['我们', '今天', '开会'])]);
check('… but a space somebody has meant stays', '我们今天开会 讨论预算', $read(['我们', '今天', '开会', '讨论', '预算'], '我们今天开会 讨论预算'));
check('Japanese', '今日は会議です。', $read(['今日', 'は', '会議', 'です。'], '今日は会議です。'));
check('Thai, as in the text', 'วันนี้เราประชุม เรื่องงบ', $read(['วันนี้', 'เรา', 'ประชุม', 'เรื่อง', 'งบ'], 'วันนี้เราประชุม เรื่องงบ'));
check('Korean has spaces', '오늘 회의가 있습니다.', $read(['오늘', '회의가', '있습니다.'], '오늘 회의가 있습니다.'));
check('something in brackets within a word', 'Alle Kolleg(innen) kommen (hoffentlich).', $read(explode('|', 'Alle|Kolleg|(innen)|kommen|(hoffentlich).'), 'Alle Kolleg(innen) kommen (hoffentlich).'));
check('two voices without a space between them stay two', ['我们开会', '好的'], array_column($w->parseResponse(['words' => $timed(['我们', '开会', '好的']), 'segments' => [['start' => 0, 'end' => 0.6, 'text' => '我们开会', 'speaker' => 'a'], ['start' => 0.6, 'end' => 0.9, 'text' => '好的', 'speaker' => 'b']]]), 'text'));
$cjk = fn (float $a, float $b, string $t): array => ['start' => $a, 'end' => $b, 'text' => $t, 'name' => 'A'];
check('a sentence without spaces is more than a word: silence behind it begins a section', 2, substr_count($w->write([$cjk(0, 3, '我们今天开会讨论预算。'), $cjk(12, 14, '大家好。')], true), '**A**'));
check('live text without spaces fills gaps as well', ['好的。', '服务器没有听到这一句话'], array_column($w->fillGaps([$seg(0, 2, '好的。')], [['start' => 10.0, 'end' => 16.0, 'text' => '服务器没有听到这一句话']]), 'text'));
check('a text without some of the words', 'Also 48.000 Euro und 9.30 Uhr.', $read(explode('|', 'Also|48|.000|Euro|und|9|.30|Uhr.'), '48.000 Euro 9.30 Uhr.'));
check('a border between two segments does not tell', '48.000 Euro. – Ja.', $read(explode('|', '48|.000|Euro.|–|Ja.'), '48', '.000 Euro.', '– Ja.'));
check('a text the server has built from the words says nothing about them', str_replace('15%', '15 %', $told), $read($cut, implode(' ', $cut)));
check('… also in several segments', '48.000 Euro. Die E-Mail um 9.30 Uhr.', $read(explode('|', '48|.000|Euro.|Die|E|-Mail|um|9|.30|Uhr.'), '48 .000 Euro.', '', 'Die E -Mail um 9 .30 Uhr.'));
check('… but a real one does', 'Es hat -5 Grad, die E-Mail kam.', $read(explode('|', 'Es|hat|-5|Grad,|die|E|-Mail|kam.'), 'Es hat -5 Grad, die E-Mail kam.'));
check('a minus keeps its space', 'Es hat -5 Grad.', $read(explode('|', 'Es|hat|-5|Grad.'), 'Es hat -5 Grad.'));
check('a word that has its own space keeps it at a border', 'Es hat -5 Grad.', $read(['Es', ' hat', ' -5', ' Grad.'], 'Es hat', '-5 Grad.'));
$gap = $w->parseResponse(['segments' => [['start' => 0, 'end' => 0.3, 'text' => ' Ja.', 'speaker' => 'a'], ['start' => 0.3, 'end' => 0.3, 'text' => ' ', 'speaker' => 'a'], ['start' => 0.3, 'end' => 2, 'text' => ' - Nein.', 'speaker' => 'b']], 'words' => $timed([' Ja.', ' -', ' Nein.'])]);
check('an empty segment between two people changes nothing', ['Ja.', '- Nein.'], array_column($gap, 'text'));
$gap = $w->parseResponse(['segments' => [['start' => 0, 'end' => 0.3, 'text' => ' Ja.', 'speaker' => 'a'], ['start' => 0.3, 'end' => 0.3, 'text' => ' ', 'speaker' => 'a'], ['start' => 0.3, 'end' => 2, 'text' => '- Nein.', 'speaker' => 'b']], 'words' => $timed([' Ja.', '-', ' Nein.'])]);
check('… also if the first word has lost its space there', ['Ja.', '- Nein.'], array_column($gap, 'text'));
check('words without punctuation stay apart', 'um 9 30 Uhr', $read(explode('|', 'um|9|30|Uhr'), 'Um 9:30 Uhr.'));
$voices = $w->parseResponse(['segments' => [['start' => 0, 'end' => 0.6, 'text' => 'Ja.', 'speaker' => 'a'], ['start' => 0.6, 'end' => 2, 'text' => '- Nein.', 'speaker' => 'b']], 'words' => $timed([' Ja', '.', '-', ' Nein.'])]);
check('nothing goes over to somebody else at a border', ['Ja.', '- Nein.'], array_column($voices, 'text'));
$long = $timed(array_merge(...array_fill(0, 600, $cut)));
$begun = microtime(true);
$w->parseResponse(['words' => $long, 'segments' => array_fill(0, 600, ['start' => 0, 'end' => 9999, 'text' => $told])]);
check('hours of speech take a moment', true, microtime(true) - $begun < 15);

check('repeated within a moment', [$seg(0.0, 1.5, 'Ja, das klingt gut.')], $w->parseResponse(['segments' => [
    ['start' => 0, 'end' => 1.5, 'text' => 'Ja, das klingt gut.'], ['start' => 1.5, 'end' => 1.6, 'text' => 'Ja, das klingt gut.'], ['start' => 1.6, 'end' => 1.6, 'text' => 'Ja, das klingt gut.']]]));
check('really said twice', 2, count($w->parseResponse(['segments' => [['start' => 0, 'end' => 1, 'text' => 'Ja, genau.'], ['start' => 1, 'end' => 1.8, 'text' => 'Ja, genau.']]])));

$new = [$seg(0, 10, 'Eins.'), $seg(30, 40, 'Zwei.')];
$live = [['start' => 1.0, 'end' => 10.0, 'text' => 'das ist schon da'], ['start' => 14.0, 'end' => 27.0, 'text' => 'das hat der server verschluckt'],
    ['start' => 28.0, 'end' => 29.0, 'text' => 'ja genau'], ['start' => 32.0, 'end' => 41.5, 'text' => 'etwas später erkannt als gesagt']];
check('live text fills gaps', ['Eins.', 'das hat der server verschluckt', 'Zwei.'], array_column($w->fillGaps($new, $live), 'text'));
// Whisper has stopped writing marks and capitals: nobody can tell a sentence from the next one
$run = 'jetzt zu den ausgaben die miete bleibt gleich oder bleibt gleich 340 euro im monat und die versicherung der strom ist teurer geworden';
$spoken = []; $time = 90.0;
foreach (explode(' ', $run) as $word) { $time += in_array($word, ['bleibt', 'und', 'der'], true) ? 0.3 : 0.05; $spoken[] = ['word' => " $word", 'start' => $time, 'end' => $time += 0.35]; }
$at = fn (string $word, int $nth = 0): float => array_values(array_filter($spoken, fn (array $x): bool => trim($x['word']) === $word))[$nth]['start'];
$click = fn (float $from, string $name): array => ['from' => $from, 'name' => $name, 'kind' => 'clicked'];
$clicks = [$click(0, 'Maria'), $click($at('bleibt', 1) + 0.9, 'Peter'), $click($at('und') + 0.7, 'Clara'), $click($at('der') + 1.1, 'Maria')];
$divided = fn (array $words, array $live = [], ?array $turns = null): array => array_map(fn (array $s): string => "{$s['name']}: {$s['text']}", $w->assignNames($w->parseResponse(['segments' => [['start' => 90, 'end' => $time, 'text' => trim(implode('', array_column($words, 'word')))]], 'words' => $words]), $turns ?? $clicks, fn (int $n): string => "Person $n", $live));
$right = ['Maria: jetzt zu den ausgaben die miete bleibt gleich oder', 'Peter: bleibt gleich 340 euro im monat', 'Clara: und die versicherung', 'Maria: der strom ist teurer geworden'];
check('without marks a sentence is divided where people have clicked', $right, $divided($spoken));
$heard = [['start' => $at('bleibt', 1) + 0.5, 'end' => 99.0, 'text' => 'Bleibt gleich 340 Euro'], ['start' => $at('und') + 0.4, 'end' => 101.0, 'text' => 'Und die Versicherung.'], ['start' => $at('der') + 0.4, 'end' => 104.0, 'text' => 'Der Strom ist teurer']];
check('… and the first words of the live text tell the exact place, also if a click was late', $right, $divided(array_map(fn (array $x): array => [...$x, 'end' => $x['end'] + 0.05], $spoken), $heard, array_map(fn (array $t): array => $t['from'] ? [...$t, 'from' => $t['from'] + 0.5] : $t, $clicks)));
check('… not without a click', ["Maria: $run"], $divided($spoken, [], [$clicks[0]]));
check('nothing of it stays in what is stored', ['end', 'name', 'speaker', 'start', 'text'], (function (array $s): array { $keys = array_keys($s); sort($keys); return $keys; })($w->assignNames($w->parseResponse(['segments' => [], 'words' => $spoken]), $clicks, fn (int $n): string => "Person $n")[0]));
$changed = $w->parseResponse(['segments' => [], 'words' => $spoken]);
$changed[0]['text'] = str_replace('die miete', 'die Büroräume im Erdgeschoß', $changed[0]['text']);
check('another text than the one it was counted in stays whole, and no word is cut', [[$changed[0]['text']], ['end', 'name', 'speaker', 'start', 'text']], (function (array $s): array { $keys = array_keys($s[0]); sort($keys); return [array_column($s, 'text'), $keys]; })($w->assignNames($changed, $clicks, fn (int $n): string => "Person $n")));
$marked = $spoken; $marked[4]['word'] .= ','; $marked[8]['word'] .= '?'; $marked[14]['word'] .= '.'; $marked[17]['word'] .= '.';
check('with marks a sentence stays whole, also if a click lies in it', 4, count($divided($marked)));

// Whisper in the browser counts the silence before the first word to its piece, the server does not (from a dictation that began after 7 s)
$start = 'Notiz zur Begehung vom Jugendzentrum am Montag, dem 11.';
$begun = [$seg(7.38, 11.52, 'Notiz zur Begehung vom Jugendzentrum am Montag, dem 11. Jänner.'), $seg(12.12, 20.32, 'Dabei waren Frau Novotny von der Hausverwaltung, Herr Brandstetter von der Firma Hollerbach und die Miriam.')];
$said = fn (float $a, float $b, string $t): array => ['start' => $a, 'end' => $b, 'text' => $t];
$filled = fn (array $new, array ...$live): array => array_column($w->fillGaps($new, $live), 'text');
$next = $said(10.2, 20.0, 'Jänner. Dabei waren Frauen Novotni von der Hausverwaltung, Herr Brandstädter von der Firma Hollabach und die Miriam');
foreach (['a day' => $start, 'no full stop' => substr($start, 0, -4), 'misheard' => 'Notiz zu Begehung vom Jugendzentrum am Montag dem 11.'] as $name => $text) {
    check("the beginning does not stand there twice after a silence: $name", array_column($begun, 'text'), $filled($begun, $said(0, 10.2, $text), $next));
}
$later = array_map(fn (array $s): array => [...$s, 'start' => $s['start'] + 60, 'end' => $s['end'] + 60], $begun);
check('… nor in the middle of a recording, after a pause', ['Gut.', ...array_column($begun, 'text')], $filled([$seg(50, 51, 'Gut.'), ...$later], $said(50, 51, 'Gut.'), $said(52, 70.2, $start)));
check('… nor with a time and an amount in another spelling', ['Wir treffen uns um 9.30 Uhr und zahlen 4.600 Euro.'], $filled([$seg(8, 11, 'Wir treffen uns um 9.30 Uhr und zahlen 4.600 Euro.')], $said(0, 10, 'Wir treffen uns um 9:30 Uhr und zahlen 4600')));
check('only what is missing is taken from a piece', ['Der Boden ist an drei Stellen gebrochen.', 'Den Schlüssel hat ab morgen die Miriam.', 'Und beim Fenster kommt Wasser herein.'],
    $filled([$seg(0, 3, 'Der Boden ist an drei Stellen gebrochen.'), $seg(20, 22, 'Und beim Fenster kommt Wasser herein.')], $said(0, 3, 'Der Boden ist an drei'), $said(3, 18, 'Stellen gebrochen. Den Schlüssel hat ab morgen die Miriam.')));
check('… also in front of what is there', ['Den Schlüssel hat ab morgen die Miriam.', 'Und beim Fenster kommt Wasser herein.'],
    $filled([$seg(20, 22, 'Und beim Fenster kommt Wasser herein.')], $said(2, 22, 'Den Schlüssel hat ab morgen die Miriam. Und beim Fenster kommt Wasser')));
check('somebody has said it twice, and the server heard it once', ['Das machen wir genau so.', 'Das machen wir genau so.'],
    $filled([$seg(0, 2, 'Das machen wir genau so.')], $said(0, 2, 'Das machen wir genau so.'), $said(8, 10, 'Das machen wir genau so.')));
check('the same small words are no repetition', ['Das ist gut und das ist auch so.', 'und das ist die Frage an den Bürgermeister'],
    $filled([$seg(0, 3, 'Das ist gut und das ist auch so.')], $said(0, 3, 'Das ist gut und das ist auch so.'), $said(7, 11, 'und das ist die Frage an den Bürgermeister')));
$end = 'Der nächste Termin vor Ort ist am 2. Februar um halb neun in der Früh.';
check('a long passage stays, also if the server has written nonsense in its place', true, in_array($end, $filled([$seg(0, 3, 'Bis dahin muss alles fertig sein.'), $seg(8, 8.5, 'Praber am gerne mit derin Schule ist es heuer fucked seat ab.')], $said(0, 3, 'Bis dahin muss alles'), $said(3, 14, 'fertig sein. ' . $end)), true));
// Short, but a sentence of its own. The silence in front of it is why the piece is looked at.
$rest = [$seg(29.6, 31.9, 'Am Dienstag ist die Straße gesperrt.')];
foreach (['a no' => 'Nicht am Dienstag.', 'an amount' => 'Stimmt, 12.400 Euro.', 'a single word' => 'Verstanden.'] as $name => $short) {
    check("a short sentence the server has left out stays: $name", [$short, $rest[0]['text']], $filled($rest, $said(11, 32.5, $short . ' Am Dienstag ist die Straße gesperrt.')));
}
check('… also behind the others', [$rest[0]['text'], 'Dann um neun.'], $filled($rest, $said(11, 34, 'Am Dienstag ist die Straße gesperrt. Dann um neun.')));
check('… and without full stops', ['nicht am dienstag', $rest[0]['text']], $filled($rest, $said(11, 32.5, 'nicht am dienstag am dienstag ist die straße gesperrt')));
check('… also an amount: the point in it is no full stop', ['Das Dach kostet 14.200 Euro.', 'nein 12.400 euro', 'Wer holt die Ziegel ab?'],
    $filled([$seg(0.6, 2.5, 'Das Dach kostet 14.200 Euro.'), $seg(21.6, 23, 'Wer holt die Ziegel ab?')], $said(0.6, 13.8, 'das dach kostet 14.200 euro nein 12.400 euro'), $said(21.6, 23, 'wer holt die ziegel ab')));
check('… also a single word between two sentences', ['Bitte nicht vor dem ersten April bezahlen.', 'verstanden', 'Die Heizung macht wieder Geräusche.'],
    $filled([$seg(10, 12.6, 'Bitte nicht vor dem ersten April bezahlen.'), $seg(30, 32, 'Die Heizung macht wieder Geräusche.')], $said(0, 14, 'bitte nicht vor dem ersten april bezahlen verstanden'), $said(30, 32, 'die heizung macht wieder geräusche')));
$alone = fn (string $word): array => $filled([$seg(10, 12.6, 'Bitte nicht vor dem ersten April bezahlen.'), $seg(30, 32, 'Die Heizung macht wieder Geräusche.')], $said(0, 14, "bitte nicht vor dem ersten april bezahlen $word"), $said(30, 32, 'die heizung macht wieder geräusche'));
foreach (['ähm', 'äh', 'hm', 'uh', 'um', 'erm', 'err', 'Äh, ähm …', 'uhm hmm'] as $word) {
    check("… but never a mere sound of hesitation: $word", 2, count($alone($word)));
}
foreach (['also', 'ja', 'nein', 'eh', 'mhm', 'ähm nein', 'erst', 'er'] as $word) {
    check("… a word stays: $word", $word, $alone($word)[1] ?? null);
}
check('… but no small word within a sentence', ['Der Bus kostet 890 Euro.'], $filled([$seg(10, 12, 'Der Bus kostet 890 Euro.')], $said(0, 12, 'der bus ähm kostet 890 euro')));
check('… also if the server has written the sentences around it into one piece', true, in_array('Dann um neun.', $filled([$seg(20, 26, 'Um halb acht ist das Tor noch zu. Wir brauchen drei Leitern.')], $said(0, 26, 'Um halb acht ist das Tor noch zu. Dann um neun. Wir brauchen drei Leitern.')), true));
check('… but not a part of a sentence', [$rest[0]['text']], $filled($rest, $said(11, 32.5, 'Am Dienstag ist die Straße gesperrt, glaub ich.')));
check('without spaces between the words', ['我们今天开会讨论预算。'], $filled([$seg(8, 11, '我们今天开会讨论预算。')], $said(0, 10, '我们今天开会讨论')));

check('accounts become mentions', "@[Anna \\[x\\]](mention://user/a%40b.at) *(00:00:00 - 00:00:01)*\n\nHallo", $w->write([$seg(0, 1, 'Hallo') + ['name' => '@Anna [x]']], true, ['@Anna [x]' => 'a@b.at']));
// Two accounts with the very same name: the browser tells them apart, and nobody reads how
$evas = [$seg(0, 1, 'Eins.') + ['name' => '@Eva (eva)'], $seg(1, 2, 'Zwei.') + ['name' => '@Eva (eva2)'], $seg(2, 3, 'Drei.') + ['name' => 'Eva'], $seg(3, 4, 'Vier.') + ['name' => '@Ben (ben)']];
$ids = ['@Eva (eva)' => 'eva', '@Eva (eva2)' => 'eva2', '@Ben (ben)' => 'ben'];
$labels = ['@Eva (eva)' => '@Eva', '@Eva (eva2)' => '@Eva'];
check('two accounts with one name', "@[Eva](mention://user/eva) *(00:00:00 - 00:00:01)*\n\nEins.\n\n@[Eva](mention://user/eva2) *(00:00:01 - 00:00:02)*\n\nZwei.\n\n**Eva** *(00:00:02 - 00:00:03)*\n\nDrei.\n\n"
    . "@[Ben (ben)](mention://user/ben) *(00:00:03 - 00:00:04)*\n\nVier.", $w->write($evas, true, $ids, labels: $labels));
check('… and names that are said: nobody is meant by one that two have', "@[Ben](mention://user/ben) *(00:00:00 - 00:00:01)*\n\nEva, kannst du das? @[Anna](mention://user/anna), hast du Zeit?\n\n@[Eva](mention://user/eva2) *(00:00:01 - 00:00:02)*\n\n@[Ben](mention://user/ben), machst du das?",
    $w->write([$seg(0, 1, 'Eva, kannst du das? Anna, hast du Zeit?') + ['name' => '@Ben'], $seg(1, 2, 'Ben, machst du das?') + ['name' => '@Eva (eva2)']], true, ['@Ben' => 'ben', '@Anna' => 'anna', '@Eva (eva)' => 'eva', '@Eva (eva2)' => 'eva2'], ['Ben', 'Eva', 'Eva', 'Anna'], $labels));
check('… and a page from before does not tell it', $w->write($evas, true, $ids), $w->write($evas, true, $ids, labels: []));
check('… without an account the name is right as well', "**@Eva** *(00:00:00 - 00:00:01)*\n\nEins.", $w->write([$evas[0]], true, [], labels: $labels));
$named = $w->assignNames($two, [['from' => 0, 'name' => '@Anna'], ['from' => 4.5, 'name' => 'Ben']], $voice);
$text = "**@Anna** *(00:00:00 - 00:00:04)*\n\nGuten Morgen zusammen.\n\n**Ben** *(00:00:05 - 00:00:09)*\n\nHallo Anna. Fangen wir an.";
check('sections', $text, $w->write($named, true));
// Nobody sees a name there, and one person dictates: a voice the server takes for another one is no reason for a paragraph
check('dictation', 'Guten Morgen zusammen. Hallo Anna. Fangen wir an.', $w->write($named, false));
check('… above all not in the middle of a sentence', "Bitte bestell die Tische bis Freitag.\n\nDanke.", $w->write([$seg(0, 2, 'Bitte bestell') + ['name' => 'Person 1'], $seg(2, 4, 'die Tische') + ['name' => 'Person 2'], $seg(4, 5, 'bis Freitag.') + ['name' => 'Person 1'], $seg(12, 13, 'Danke.') + ['name' => 'Person 2']], false));
$n = fn (float $a, float $b, string $t): array => ['start' => $a, 'end' => $b, 'text' => $t, 'name' => 'A'];
check('new section after silence', 2, substr_count($w->write([$n(0, 1, 'Das ist gut.'), $n(6, 7, 'Weiter.')], true), '**A**'));
check('short start waits', 1, substr_count($w->write([$n(0, 1, 'Ja.'), $n(8, 9, 'Weiter geht es.')], true), '**A**'));
$long = array_map(fn (int $i): array => $n($i, $i + 1, str_repeat('Wort ', 20) . 'Ende.'), range(0, 11));
check('long speech gets paragraphs', true, substr_count($w->write($long, true), "\n\n") >= 2);
// The same cases as in tests/js/sections.test.js
foreach (json_decode(file_get_contents(__DIR__ . '/../sections.json'), true) as $case) {
    preg_match_all('/^\*\*A\*\* \*\((.+?) - (.+?)\)\*\n\n(.+?)(?=\n\n\*\*A\*\*|\z)/ms', $w->write(array_map(fn (array $piece): array => $n(...$piece), $case['segments']), true), $found, PREG_SET_ORDER);
    $at = fn (string $time): int => (int)strtotime("1970-01-01 $time UTC");
    check('long sections: ' . $case['name'], $case['sections'], array_map(fn (array $m): array => [$at($m[1]), $at($m[2]), str_replace("\n\n", ' ', stripslashes($m[3]))], $found));
}

// Headings people have put between the sections. The same cases as in tests/js/topics.test.js, first as the live transcript,
// then as the more accurate text of the same words
$doc = "# Sitzung\n\n*Scribe - 31.12.2026, 10:00:00*\n\n---\n\n";
$clock = fn (string $range): string => preg_replace_callback('/\d+/', fn (array $m): string => gmdate('H:i:s', (int)$m[0]), str_replace('-', ' - ', $range));
$paper = fn (array $lines): string => implode("\n\n", array_map(fn (string $line): string => preg_match('/^(\w+) (\d+-\d+)$/', $line, $m) ? "**$m[1]** *(" . $clock($m[2]) . ')*' : $line, $lines));
$say = fn (string $name, float $start, float $end, string $text): array => compact('name', 'start', 'end', 'text');
$weave = fn (array $said, string $divided): string => $w->write($said, true, divided: $doc . $divided);
foreach (json_decode(file_get_contents(__DIR__ . '/../topics.json'), true) as $case) {
    $live = $paper($case['document']);
    $said = array_map(fn (array $piece): array => $say(...$piece), array_values(array_filter($case['said'], is_array(...))));
    check('topics: ' . $case['name'], $live, $weave($said, $live));
    $bare = preg_replace('/^#.+\n\n|\n\n#.+\z/m', '', $live);
    check('… they are no edit', $w->hashBody($doc . $bare, 0, true), $w->hashBody($doc . $live, 0, true));
    check('… and in a dictation they are', false, $w->hashBody($doc . $bare) === $w->hashBody($doc . $live));
}
$live = $paper(['Anna 0-9', 'also damit ist das budget beschlossen gut', '#### Sommerfest', 'Anna 12-20', 'kommen wir zum sommerfest das zelt kommt am freitag']);
check('other words, other borders: it goes between the same two sentences, also in the middle of a long piece', $paper(['Anna 0-5', 'Damit ist das Budget beschlossen. Gut.', '#### Sommerfest', 'Anna 5-14', 'Kommen wir zum Sommerfest. Das Zelt kommt am Freitag.']),
    $weave([$say('Anna', 0, 14, 'Damit ist das Budget beschlossen. Gut. Kommen wir zum Sommerfest. Das Zelt kommt am Freitag.')], $live));
check('the live text was late, and "Ja." stands there three times: the words say where', $paper(['Ben 0-3', 'Ja. Der Zaun ist fertig.', 'Anna 3-4', 'Ja.', '#### Tor', 'Ben 7-9', 'Ja. Das Tor klemmt noch.']),
    $weave([$say('Ben', 0, 3, 'Ja. Der Zaun ist fertig.'), $say('Anna', 3, 4, 'Ja.'), $say('Ben', 7, 9, 'Ja. Das Tor klemmt noch.')], $paper(['Ben 2-5', 'Ja. Der Zaun ist fertig.', 'Anna 5-6', 'Ja.', '#### Tor', 'Ben 9-11', 'Ja. Das Tor klemmt noch.'])));
$middle = $paper(['Anna 0-60', 'Der Zaun ist fertig und das Tor klemmt noch.', '#### Fest', 'Das Fest ist im Juli und wir brauchen ein Zelt.']);
check('in the middle of a section: what stands below it gets its name', $paper(['Anna 0-40', 'Der Zaun ist fertig und das Tor klemmt noch.', '#### Fest', 'Anna 41-60', 'Das Fest ist im Juli und wir brauchen ein Zelt.']),
    $weave([$say('Anna', 0, 40, 'Der Zaun ist fertig und das Tor klemmt noch.'), $say('Anna', 41, 60, 'Das Fest ist im Juli und wir brauchen ein Zelt.')], $middle));
check('no word is the same: the time decides', $paper(['Anna 0-4', 'One two three.', '#### Fest', 'Anna 9-12', 'Four five six.']), $weave([$say('Anna', 0, 4, 'One two three.'), $say('Anna', 9, 12, 'Four five six.')], $paper(['Anna 0-5', 'Eins zwei drei.', '#### Fest', 'Ben 10-13', 'Vier fünf sechs.'])));
check('a sentence only the server has heard, above all of it', $paper(['Anna 0-2', 'Guten Morgen zusammen.', '#### Fest', 'Ben 30-33', 'Das Fest ist im Juli.']), $weave([$say('Anna', 0, 2, 'Guten Morgen zusammen.'), $say('Ben', 30, 33, 'Das Fest ist im Juli.')], $paper(['Anna 0-2', 'guten morgen', '#### Fest', 'Ben 31-34', 'das fest ist im juli'])));
check('signs in a title stay as they are', $paper(['Anna 0-4', 'Der Zaun ist fertig.', '#### A \\& B: *neu* [x]', 'Ben 5-9', 'Das Tor klemmt noch.']), $weave([$say('Anna', 0, 4, 'Der Zaun ist fertig.'), $say('Ben', 5, 9, 'Das Tor klemmt noch.')], $paper(['Anna 0-4', 'Der Zaun ist fertig.', '#### A \\& B: *neu* [x]', 'Ben 5-9', 'Das Tor klemmt noch.'])));
check('Chinese has no spaces', $paper(['Anna 0-4', '预算已经通过了。', '#### Fest', 'Anna 4-8', '现在我们谈夏天的节日。']), $weave([$say('Anna', 0, 4, '预算已经通过了。'), $say('Anna', 4, 8, '现在我们谈夏天的节日。')], $paper(['Anna 0-8', '预算已经通过了', '#### Fest', '现在我们谈夏天的节日'])));
$timed = $paper(['Anna 0-4', 'Der Zaun ist fertig.', '#### Pause (00:00:05 - 00:00:06)']);
check('one with a time is an edit, and is missed', [false, false], [$w->hashBody($doc . $timed, 0, true) === $w->hashBody($doc . $paper(['Anna 0-4', 'Der Zaun ist fertig.']), 0, true), $w->hasAllHeadings($doc . $timed, $doc)]);
check('title and overview stay an edit', false, $w->hashBody($doc . $paper(['Anna 0-4', 'Ja gut so.']), 0, true) === $w->hashBody($doc . $paper(['Anna 0-4', 'Ja gut so.', '## Fest']), 0, true));

check('a dictation keeps its paragraphs', $w->write($long, false), implode("\n\n", array_map(fn (array $m): string => $m[0], [[implode(' ', array_column(array_slice($long, 0, 6), 'text'))], [implode(' ', array_column(array_slice($long, 6), 'text'))]])));
check('no markup from the server', '\\[x\\](http://a) \\<b\\> \\*\\*', $w->write([$n(0, 1, '[x](http://a) <b> **')], false));
check('no list', '1\\. Punkt', $w->write([$n(0, 1, '1. Punkt')], false));

$doc = "# Titel\n\n*Scribe - 24.12.2026, 09:00:00*\n\n---\n\n";
check('replace keeps the header', $doc . "$text\n", $w->replaceBody($doc . "**B** *(00:00:00 - 00:00:02)*\n\nalt\n", $text));
check('replace in a dictation', $doc . "Neu.\n", $w->replaceBody($doc . "alt eins\n\nalt zwei\n", 'Neu.'));
check('new title is no change', $w->hashBody($doc . $text), $w->hashBody(str_replace('Titel', 'Budget', $doc) . "$text\n"));
check('new word is a change', false, $w->hashBody($doc . $text) === $w->hashBody($doc . "$text!"));
$long = $doc . "Alt eins.\n\n- Punkt\n- noch einer\n\nAlt zwei \\*wichtig\\*.\n\nneu eins\n\nneu zwei &amp; drei\n";
check('replace only what was dictated last', $doc . "Alt eins.\n\n- Punkt\n- noch einer\n\nAlt zwei \\*wichtig\\*.\n\nNeu.\n", $w->replaceBody($long, 'Neu.', 2));
check('knows what was dictated last', true, $w->endsWith($long, 2, ['Neu eins', 'neu zwei & drei.']));
check('… not one paragraph too many', false, $w->endsWith($long, 3, ['Neu eins', 'neu zwei & drei.']));
check('… not if it was changed', false, $w->endsWith($long, 2, ['Neu eins', 'neu zwei & vier.']));
check('… never without text', false, $w->endsWith($doc, 1, ['']));
check('a change above does not count', $w->hashBody($long, 2), $w->hashBody(str_replace('Alt eins', 'Ganz neu', $long), 2));
check('a change below does', false, $w->hashBody($long, 2) === $w->hashBody($long . "\nNotiz\n", 2));
// A tidied dictation has no title and no date, and somebody goes on dictating
check('replace only the last paragraph, with nothing above the text', "## Punkte\n\nSehr geehrte Frau Huber,\n\nNeu.\n", $w->replaceBody("## Punkte\n\nSehr geehrte Frau Huber,\n\nalt\n", 'Neu.', 1));
check('more paragraphs than there are', $doc . "Neu.\n", $w->replaceBody($doc . "alt\n", 'Neu.', 5));
check('split loses nothing', $doc . $text, implode('', $w->split($doc . $text)));

// What was written down stands above what was said, and is no part of it
$overview = "## Überblick\n\n**Beschlüsse**\n\n* Fest im Stadtpark *(00:00:02)*\n* Miete 850 Euro\n\n  mit Kaution\n\n**Aufgaben**\n\n- [ ] Ben: Stadt anrufen (bis Mi., 30. Dez. 2026) *(00:00:07)*\n\n";
$old = "**@Anna** *(00:00:00 - 00:00:02)*\n\nalter Text\n";
check('the overview is not replaced', $doc . $overview . "$text\n", $w->replaceBody($doc . $overview . $old, $text, 0, true));
check('an entry is no change, whenever it is made', 1, count(array_unique([
    $w->hashBody($doc . $old, 0, true), $w->hashBody($doc . $overview . $old, 0, true), $w->hashBody($doc . str_replace('Ben:', 'Paul:', $overview) . $old, 0, true)])));
check('… also if only one person speaks', $doc . $overview . "**Anna** *(00:00:00 - 00:00:09)*\n\nAlles von mir.\n", $w->replaceBody($doc . $overview . "**Anna** *(00:00:00 - 00:00:02)*\n\nalles\n", "**Anna** *(00:00:00 - 00:00:09)*\n\nAlles von mir.", 0, true));
check('nothing was recognized live, but something written down', $doc . $overview . "$text\n", $w->replaceBody($doc . $overview, $text, 0, true));
check('… and the entry is no text', $w->hashBody($doc, 0, true), $w->hashBody($doc . $overview, 0, true));
check('… but what somebody has typed below is', false, $w->hashBody($doc . $overview, 0, true) === $w->hashBody($doc . $overview . "Eigener Text\n", 0, true));
// What people write themselves into the overview is more important than a tidy document
$task = "**Aufgaben**\n\n* [ ] Ben: Stadt anrufen *(00:00:07)*\n\n";
foreach (['a remark between two lists' => "## Überblick\n\n**Beschlüsse**\n\n* Fest im Park *(00:00:02)*\n\nBitte prüfen!\n\n$task", 'a heading above it' => "## Tagesordnung\n\n## Überblick\n\n$task", 'a heading in it' => "## Überblick\n\n### Budget\n\n$task"] as $name => $own) {
    check("nothing was recognized live: $name stays, with everything below", $doc . $own . "$text\n", $w->replaceBody($doc . $own, $text, 0, true));
    check('… and is noticed', true, $w->hasOwnText($doc . $own));
}
check('an ordinary overview is no text of their own', [false, false, false], [$w->hasOwnText($doc . $overview), $w->hasOwnText($doc), $w->hasOwnText($doc . $overview . $old)]);
$entries = "## Überblick\n\n**Notizen**\n\n" . str_repeat("* Eintrag mit etwas mehr Text *(00:00:02)*\n", 5000) . "\n";
check('however long it is', "$text\n", $w->split($doc . $entries . "$text\n", true)[1]);
check('… also without any text', "Eigener Text\n", trim($w->split($doc . $entries . "Eigener Text\n", true)[1]) . "\n");
// A helper has written down the first entry before the first section had reached them: it stands below that section
$second = "**Ben** *(00:00:05 - 00:00:09)*\n\nIch rufe an.\n";
$late = $doc . $old . "\n" . $overview . $second;
check('an overview between two sections goes above them and is not lost', $doc . $overview . "$text\n", $w->replaceBody($late, $text, 0, true));
check('… it is no text', $w->hashBody($doc . $old . "\n" . $second, 0, true), $w->hashBody($late, 0, true));
check('… also at the end', $doc . $overview . "$text\n", $w->replaceBody($doc . $old . "\n" . $overview, $text, 0, true));
$kind = "**Aufgaben**\n\n- [ ] Ben: Stadt anrufen *(00:00:07)*\n\n";
check('… or only a kind of it', $doc . $overview . $kind . "$text\n", $w->replaceBody($doc . $overview . $old . "\n" . $kind . $second, $text, 0, true));
check('… also without a time, if there is an overview', $doc . $overview . "**Notizen**\n\n* Selbst getippt\n\n$text\n", $w->replaceBody($doc . $overview . $old . "\n**Notizen**\n\n* Selbst getippt\n\n" . $second, $text, 0, true));
foreach (['a heading with text' => "## Überblick\n\nAlles gut.\n\n", 'notes in bold' => "**Notizen**\n\n* Milch kaufen\n\n", 'another heading' => "## Notizen\n\n* Milch *(00:00:07)*\n\n"] as $name => $own) {
    check("what people write themselves stays in the text: $name", $w->hashBody($doc . $old . "\n" . $own . $second, 0, true) !== $w->hashBody($doc . $old . "\n" . $second, 0, true), true);
}
$written = file_get_contents(__DIR__ . '/../../src/utils/noteKinds.js');
preg_match('/WRITTEN = \{.*?\n\}/s', $written, $titles);
preg_match_all("/'([^']+)'/", $titles[0], $titles);
check('it knows every heading the page may write', [], array_values(array_filter($titles[1], fn (string $title): bool => !preg_match((new ReflectionClassConstant(TranscriptWriter::class, 'KIND'))->getValue(), "**$title**") && !preg_match((new ReflectionClassConstant(TranscriptWriter::class, 'OVERVIEW'))->getValue(), "## $title") && !preg_match((new ReflectionClassConstant(TranscriptWriter::class, 'TRANSCRIPT'))->getValue(), "## $title"))));
check('a dictation with a heading and a list has no overview', $doc . "Neu.\n", $w->replaceBody($doc . "## Einkauf\n\n* Milch\n* Brot\n", 'Neu.'));
// The same with real headings, and one above what was said. Documents in bold stay as they are, see above.
$fresh = str_replace(['**Beschlüsse**', '**Aufgaben**'], ['#### Beschlüsse', '#### Aufgaben'], $overview);
$heading = "## Mitschrift\n\n";
foreach (['####' => $fresh, '###' => str_replace('####', '###', $fresh), '### in bold' => preg_replace('/^#### (.+)$/m', '### **$1**', $fresh)] as $name => $entries) {
    $whole = $doc . $entries . $heading;
    check("$name: the heading above the text stays", $whole . "$text\n", $w->replaceBody($whole . $old, $text, 0, true));
    check('… it is no text', $w->hashBody($doc . $old, 0, true), $w->hashBody($whole . $old, 0, true));
    check('… also if nothing was recognized live', [$whole . "$text\n", false, $w->hashBody($doc, 0, true)], [$w->replaceBody($whole, $text, 0, true), $w->hasOwnText($whole), $w->hashBody($whole, 0, true)]);
    check('… but what somebody has typed below is', true, $w->hasOwnText($whole . "Eigener Text\n"));
    foreach (['between two sections' => $doc . $old . "\n" . $entries . $heading . $second, 'at the end' => $doc . $old . "\n" . $entries . $heading] as $place => $crossed) {
        check("$name: written $place in the same moment, it goes above them", $whole . "$text\n", $w->replaceBody($crossed, $text, 0, true));
    }
}
$points = "## Überblick\n\n#### Notizen\n\n* Es regnet *(00:00:07)*\n\n";
check('the name of a list that is gone goes along', $doc . str_replace('#### Auf', "#### Notizen\n\n#### Auf", $fresh) . $heading . "$text\n", $w->replaceBody($doc . $old . "\n" . str_replace('#### Auf', "#### Notizen\n\n#### Auf", $fresh) . $heading . $second, $text, 0, true));
check('two overviews below one heading', $doc . $fresh . $points . $heading . "$text\n", $w->replaceBody($doc . $fresh . $heading . $old . "\n" . $points . $heading . $second, $text, 0, true));
check('… also if nothing was recognized live', false, $w->hasOwnText($doc . $fresh . $heading . $points . $heading));
foreach (['###', '####', '#####', '######'] as $level) {
    $own = "$level Budget\n\n";
    check("$level put above the first section by hand stays there", $doc . $fresh . $heading . $own . "$text\n", $w->replaceBody($doc . $fresh . $heading . $own . $old, $text, 0, true));
    check('… and is no edit', $w->hashBody($doc . $old, 0, true), $w->hashBody($doc . $fresh . $heading . $own . $old, 0, true));
    check('… and neither is one further down', true, $w->hashBody($doc . $old . "\n" . $second, 0, true) === $w->hashBody($doc . $old . "\n" . $own . $second, 0, true));
}
check('the heading of an agenda without entries stays', $doc . "## Agenda\n\n* 1. Budget\n\n" . $heading . "$text\n", $w->replaceBody($doc . "## Agenda\n\n* 1. Budget\n\n" . $heading . $old, $text, 0, true));
foreach (['a heading of their own' => "## Mitschrift\n\n", 'an item with the name of a kind' => "#### Notizen\n\n", '… and a list below it' => "#### Notizen\n\n* Milch\n\n"] as $name => $own) {
    check("in the middle of the text it is a part of it: $name", [$doc . $fresh . $heading, true], [($parts = $w->split($doc . $fresh . $heading . $old . "\n" . $own . $second, true))[0], str_contains($parts[1], $own)]);
}
// Behind the time stands what everybody has to know who reads it
$remark = "# Titel\n\n*Scribe - 28.12.2026, 08:30:37 – 09:15:02 · Nur das Mikrofon wurde aufgenommen, nicht der Videoanruf*\n\n---\n\n";
check('a remark stays above the better text', $remark . "$text\n", $w->replaceBody($remark . $old, $text, 0, true));
check('… in a dictation as well', $remark . "Neu.\n", $w->replaceBody($remark . "alt eins\n\nalt zwei\n", 'Neu.'));
check('… also if nothing was recognized live', [$remark . "$text\n", false], [$w->replaceBody($remark, $text, 0, true), $w->hasOwnText($remark)]);
// Behind the end of the sound: real answers of large-v3-turbo for a dictation of 104.5 s
$last = $seg(102.4, 103.46, 'Das war es fürs Erste.');
$end = fn (array $segments, float $duration = 104.5): array => array_map(fn (array $s): array => [$s['text'], $s['end']], $w->endWithSound($segments, $duration));
check('the last sentence once more, until 2:11, goes', [[$last['text'], 103.46]], $end([$last, $seg(103.46, 131.06, 'Das war es fürs Erste.')]));
check('… also if only its last word comes back', [[$last['text'], 103.46]], $end([$last, $seg(103.44, 127.32, 'Erste.')]));
check('what begins behind the end nobody has said', [[$last['text'], 103.46]], $end([$last, $seg(104.84, 104.92, 'Vielen Dank.'), $seg(110.0, 112.0, 'Untertitel.')]));
check('in case of doubt text stays: a little behind the end, or said twice', [['Danke.', 104.0], ['Danke.', 104.5], ['Baba.', 104.7]],
    $end([$seg(103.5, 104.0, 'Danke.'), $seg(104.1, 105.2, 'Danke.'), $seg(104.7, 104.9, 'Baba.')]));
check('… another sentence, or another voice, with an end that cannot be', [['Danke.', 103.0], ['Danke.', 104.5], ['Bis morgen.', 104.5]],
    $end([$seg(102.0, 103.0, 'Danke.', 'A'), $seg(103.2, 120.0, 'Danke.', 'B'), $seg(104.0, 130.0, 'Bis morgen.', 'B')]));
check('… a word that only ends like the one before', [['Das war der Anfang.', 103.0], ['Fang.', 104.5]], $end([$seg(102.0, 103.0, 'Das war der Anfang.'), $seg(103.2, 120.0, 'Fang.')]));
$warnings = [];
set_error_handler(function (int $level, string $message) use (&$warnings): bool { $warnings[] = $message; return true; });
check('nothing but what lies behind the end: nothing stays, and nothing is written into the log', [[], []], [$end([$seg(110.0, 112.0, 'Vielen Dank.')]), $warnings]);
restore_error_handler();
check('nothing changes within the sound', [['Ja.', 3.0], ['Ja.', 9.0]], $end([$seg(1.0, 3.0, 'Ja.'), $seg(4.0, 9.0, 'Ja.')]));
// Whoever is spoken to by name, the same as in tests/js/mentions.test.js
$ask = $seg(0, 9, 'Anna, kannst du die [Tische] bestellen? Danke, Anna. Clara, hast du Zeit? - Gut.') + ['name' => '@Ben Wolf'];
$accounts = ['@Anna Berger' => 'a@b.at', '@Ben Wolf' => 'ben'];
$body = fn (array $people, array $segments = [], array $ids = []): string => preg_replace('/^.*\n\n/', '', $w->write($segments ?: [$ask], true, $ids ?: $accounts, $people));
$plain = 'Anna, kannst du die \\[Tische\\] bestellen? Danke, Anna. Clara, hast du Zeit? - Gut.';
$linked = '@[Anna](mention://user/a%40b.at)' . substr($plain, 4);
check('whoever is spoken to becomes a mention, the first time and with an account', $linked, $body(['Anna Berger', 'Ben Wolf', 'Clara Huber']));
check('two Annas, one of them without an account', $plain, $body(['Anna Berger', 'Anna Kern', 'Ben Wolf']));
check('two people with the very same name', $plain, $body(['Anna Berger', 'Anna Berger', 'Ben Wolf']));
check('… or two accounts', $plain, $body(['Anna Berger', 'Ben Wolf'], [], [...$accounts, 'Anna Berger' => 'other']));
check('nobody without people', $plain, preg_replace('/^.*\n\n/', '', $w->write([$ask], true, $accounts)));
check('a dictation has none', $plain, $w->write([$ask], false, $accounts, ['Anna Berger']));
check('text behind a mention begins no list', "@[Anna](mention://user/a%40b.at)? 1. Punkt", $body(['Anna Berger'], [$seg(0, 9, 'Anna? 1. Punkt') + ['name' => '@Ben Wolf']]));
[$with, $without] = array_map(fn (string $spoken): string => $doc . "@[Ben Wolf](mention://user/ben) *(00:00:00 - 00:00:09)*\n\n$spoken\n", [$linked, $plain]);
check('a mention is its bare name', true, $w->hashBody($with, 0, true) === $w->hashBody($without, 0, true));
check('… but not the one above the text', false, $w->hashBody($with, 0, true) === $w->hashBody(str_replace('@[Ben Wolf](mention://user/ben)', 'Ben Wolf', $with), 0, true));
check('only those in the text count', [1, 0], [$w->countMentions($with, true), $w->countMentions($without, true)]);
check('without them the headings stay', $without, $w->withoutMentions($with));
// Whoever has a task in the overview may be an account, see notesDocument.js
$overview = fn (string $who, string $speech = "Eva *(00:00:01 - 00:00:05)*\n\nWer schickt die Liste?\n") => "# B\n\n*Scribe - 15.12.2026, 10:02:00*\n\n---\n\n## Overview\n\n#### Tasks\n\n- [ ] $who: Liste schicken *(00:00:03)*\n\n## Transcript\n\n$speech";
[$byName, $byAccount] = [$overview('Pablo Moser'), $overview('@[Pablo Moser](mention://user/pablo)')];
check('the account of a task is no edit, and nobody is mentioned in what was said', [true, true, 0], [$w->hashBody($byName, 0, true) === $w->hashBody($byAccount, 0, true), $w->hashWords($byName, true) === $w->hashWords($byAccount, true), $w->countMentions($byAccount, true)]);
check('… and it stays with the more accurate text', $overview('@[Pablo Moser](mention://user/pablo)', "Eva *(00:00:01 - 00:00:05)*\n\nNeu.\n"), $w->replaceBody($byAccount, "Eva *(00:00:01 - 00:00:05)*\n\nNeu.", 0, true));
check('… also if nothing was recognized live', [false, true], [$w->hasOwnText($overview('@[Pablo Moser](mention://user/pablo)', '')), $w->hasOwnText($overview('@[Pablo Moser](mention://user/pablo)', "Selbst getippt.\n"))]);
$late = str_replace("## Overview", "Eva *(00:00:00 - 00:00:01)*\n\nGuten Morgen.\n\n## Overview", $byAccount);
check('… and if the overview stands between two sections', 0, $w->countMentions($late, true));
check('the end of a dictation, with a mention', true, $w->endsWith($doc . "Danke, @[Anna](mention://user/anna).\n", 1, ['Danke, Anna.']));
echo $failed ? "\n$failed failed\n" : "\nall good\n";
exit($failed ? 1 : 0);
