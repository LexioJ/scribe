<?php
// Run with: php tests/php/transcriptWriter.php
declare(strict_types=1);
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
check('nobody at all', ['Person 1'], $names($w->assignNames([$seg(0, 1, 'Hallo')], [], $voice)));

$word = fn (float $start, float $end, string $word): array => compact('start', 'end', 'word');
check('voices named only per segment', [$seg(0.0, 1.0, 'Wer macht das?', 'S0'), $seg(1.1, 1.5, 'Ich', 'S1'), $seg(1.6, 2.0, 'gut', 'S0')], $w->parseResponse([
    'segments' => [['start' => 0, 'end' => 1, 'text' => 'Wer macht das?', 'speaker' => 'S0'], ['start' => 1.05, 'end' => 1.55, 'text' => 'Ich', 'speaker' => 'S1'], ['start' => 1.56, 'end' => 2, 'text' => 'gut', 'speaker' => 'S0']],
    'words' => [$word(0, 0.3, 'Wer'), $word(0.3, 0.6, 'macht'), $word(0.6, 1, 'das?'), $word(1.1, 1.5, 'Ich'), $word(1.6, 2, 'gut')]]));

check('word with a hyphen', 'Ein Spoiler-Alarm - ja.', $w->parseResponse(['segments' => [], 'words' => [
    $word(0, 0.1, 'Ein'), $word(0.1, 0.4, 'Spoiler'), $word(2.4, 2.8, '-Alarm'), $word(2.8, 2.9, '-'), $word(2.9, 3, 'ja.')]])[0]['text']);
check('repeated within a moment', [$seg(0.0, 1.5, 'Ja, das klingt gut.')], $w->parseResponse(['segments' => [
    ['start' => 0, 'end' => 1.5, 'text' => 'Ja, das klingt gut.'], ['start' => 1.5, 'end' => 1.6, 'text' => 'Ja, das klingt gut.'], ['start' => 1.6, 'end' => 1.6, 'text' => 'Ja, das klingt gut.']]]));
check('really said twice', 2, count($w->parseResponse(['segments' => [['start' => 0, 'end' => 1, 'text' => 'Ja, genau.'], ['start' => 1, 'end' => 1.8, 'text' => 'Ja, genau.']]])));

$new = [$seg(0, 10, 'Eins.'), $seg(30, 40, 'Zwei.')];
$live = [['start' => 1.0, 'end' => 10.0, 'text' => 'das ist schon da'], ['start' => 14.0, 'end' => 27.0, 'text' => 'das hat der server verschluckt'],
    ['start' => 28.0, 'end' => 29.0, 'text' => 'ja genau'], ['start' => 32.0, 'end' => 41.5, 'text' => 'etwas später erkannt als gesagt']];
check('live text fills gaps', ['Eins.', 'das hat der server verschluckt', 'Zwei.'], array_column($w->fillGaps($new, $live), 'text'));

check('accounts become mentions', "@[Anna \\[x\\]](mention://user/a%40b.at) *(00:00:00 - 00:00:01)*\n\nHallo", $w->write([$seg(0, 1, 'Hallo') + ['name' => '@Anna [x]']], true, ['@Anna [x]' => 'a@b.at']));
$named = $w->assignNames($two, [['from' => 0, 'name' => '@Anna'], ['from' => 4.5, 'name' => 'Ben']], $voice);
$text = "**@Anna** *(00:00:00 - 00:00:04)*\n\nGuten Morgen zusammen.\n\n**Ben** *(00:00:05 - 00:00:09)*\n\nHallo Anna. Fangen wir an.";
check('sections', $text, $w->write($named, true));
check('dictation', "Guten Morgen zusammen.\n\nHallo Anna. Fangen wir an.", $w->write($named, false));
$n = fn (float $a, float $b, string $t): array => ['start' => $a, 'end' => $b, 'text' => $t, 'name' => 'A'];
check('new section after silence', 2, substr_count($w->write([$n(0, 1, 'Das ist gut.'), $n(6, 7, 'Weiter.')], true), '**A**'));
check('short start waits', 1, substr_count($w->write([$n(0, 1, 'Ja.'), $n(8, 9, 'Weiter geht es.')], true), '**A**'));
$long = array_map(fn (int $i): array => $n($i, $i + 1, str_repeat('Wort ', 20) . 'Ende.'), range(0, 11));
check('long speech gets paragraphs', true, substr_count($w->write($long, true), "\n\n") >= 2);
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
check('more paragraphs than there are', $doc . "Neu.\n", $w->replaceBody($doc . "alt\n", 'Neu.', 5));
check('split loses nothing', $doc . $text, implode('', $w->split($doc . $text)));
echo $failed ? "\n$failed failed\n" : "\nall good\n";
exit($failed ? 1 : 0);
