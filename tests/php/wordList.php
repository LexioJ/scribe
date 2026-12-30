<?php
declare(strict_types=1);
require __DIR__ . '/../../lib/Service/WordList.php';

function check(string $what, mixed $expected, mixed $actual): void {
    if ($expected !== $actual) {
        echo "FAIL $what\nexpected: " . var_export($expected, true) . "\nactual:   " . var_export($actual, true) . "\n";
        exit(1);
    }
}

$list = new OCA\Scribe\Service\WordList();
// The same cases as for the live text in tests/js/words.test.js
['words' => $words, 'cases' => $cases] = json_decode(file_get_contents(__DIR__ . '/../words.json'), true);
foreach ($cases as [$text, $expected]) {
    check($text, $expected, $list->correct($text, $words));
}
check('no words', 'Hallo', $list->correct('Hallo', []));
check('later words win', 'B', $list->correct('x', [['word' => 'A', 'heard' => ['x']], ['word' => 'B', 'heard' => ['X']]]));
check('numbers as spelling', 'Raum zwölf', $list->correct('Raum 12', [['word' => 'zwölf', 'heard' => ['12']]]));
check('clean', [['word' => 'Jelinek', 'heard' => ['Jelineks']]], $list->clean([
    ['word' => " Jelinek\n", 'heard' => ['Jelineks', 'Jelineks', '', 'Jelinek', 5]], ['word' => ''], 'text', ['heard' => ['x']],
]));
check('at most 200 words', 200, count($list->clean(array_map(fn (int $i): array => ['word' => "w$i"], range(1, 300)))));
check('hint', 'Jelinek. BHAG.', $list->hint([['word' => 'Jelinek', 'heard' => []], ['word' => 'BHAG', 'heard' => ['x']]]));
check('no hint', '', $list->hint([]));
$long = $list->hint(array_map(fn (int $i): array => ['word' => "Begriff$i", 'heard' => []], range(1, 200)));
check('hint keeps the last words', true, mb_strlen($long) <= 501 && str_ends_with($long, 'Begriff200.'));
$own = [['word' => 'Czepanski', 'heard' => ['Tschepanski']], ['word' => 'Jelinek', 'heard' => ['czepanski', 'Jelinck']]];
check('add', [['word' => 'Jelinek', 'heard' => ['Jelinck']], ['word' => 'Szczepanski', 'heard' => ['Czepanski', 'Tschepanski']]], $list->add($own, 'Szczepanski', ' Czepanski '));
check('add to a known word', [['word' => 'Jelinek', 'heard' => ['Jelincks', 'Jelinck']]], $list->add([['word' => 'Jelinek', 'heard' => ['Jelinck']]], 'Jelinek', 'Jelincks'));
foreach ([['', 'x'], ['x', ' '], ['x', 'x']] as [$word, $heard]) {
    try {
        $list->add([], $word, $heard);
        check('refuses', true, false);
    } catch (InvalidArgumentException) {
    }
}

// What a page sends that was open while others have changed the list. Written shortly: word => spellings
$long = fn (array $short): array => array_map(fn ($word, $heard): array => ['word' => (string)$word, 'heard' => $heard], array_keys($short), $short);
$loaded = ['Jelinek' => ['Jelinck'], 'BHAG' => []];
foreach ([
    'nobody else' => [$loaded, ['Jelinek' => ['Jelinck', 'Jelink'], '12' => []], $loaded, ['Jelinek' => ['Jelinck', 'Jelink'], '12' => []]],
    'a word remembered elsewhere stays' => [$loaded + ['Aşkın' => ['Askin']], $loaded + ['Zirmeto' => []], $loaded, $loaded + ['Zirmeto' => [], 'Aşkın' => ['Askin']]],
    'and a spelling' => [['BHAG' => [], 'Jelinek' => ['Jelineck', 'Jelinck']], ['Jelinek' => ['Jelinck', 'Jelink'], 'BHAG' => []], $loaded, ['Jelinek' => ['Jelinck', 'Jelink', 'Jelineck'], 'BHAG' => []]],
    'a spelling removed here goes, the new one from elsewhere stays' => [['Jelinek' => ['Neu', 'Jelinck']], ['Jelinek' => []], ['Jelinek' => ['Jelinck']], ['Jelinek' => ['Neu']]],
    'removed here' => [$loaded, ['BHAG' => []], $loaded, ['BHAG' => []]],
    'removed here, but corrected elsewhere: only what this page did not know' => [['Jelinek' => ['Neu', 'Jelinck']], [], ['Jelinek' => ['Jelinck']], ['Jelinek' => ['Neu']]],
    'removed elsewhere does not come back' => [['BHAG' => []], $loaded + ['Neu' => []], $loaded, ['BHAG' => [], 'Neu' => []]],
    'removed elsewhere, changed here' => [['BHAG' => []], ['Jelinek' => ['Jelinck', 'Jelink'], 'BHAG' => []], $loaded, ['Jelinek' => ['Jelinck', 'Jelink'], 'BHAG' => []]],
    'the same added twice' => [$loaded + ['Aşkın' => ['Askin']], $loaded + ['Aşkın' => ['Ashkin']], $loaded, $loaded + ['Aşkın' => ['Ashkin', 'Askin']]],
    'a page from before the update does not tell what it knew: nothing goes' => [$loaded + ['Aşkın' => ['Askin']], ['Jelinek' => ['Jelink'], 'Zirmeto' => []], null, ['Jelinek' => ['Jelink', 'Jelinck'], 'Zirmeto' => [], 'BHAG' => [], 'Aşkın' => ['Askin']]],
] as $what => [$stored, $words, $before, $expected]) {
    check("merge: $what", $long($expected), $list->merge($long($stored), $long($words), $before === null ? null : $long($before)));
}
$words = $list->add($long(['Czepanski' => ['Tschepanski'], 'Aşkın' => []]), 'Szczepanski', 'Czepanski');
check('taking back a corrected word, while another one was added', $long(['Czepanski' => ['Tschepanski'], 'Aşkın' => [], 'Neu' => []]), $list->merge([...$words, ...$long(['Neu' => []])], $long(['Czepanski' => ['Tschepanski'], 'Aşkın' => []]), $words));
$many = fn (string $name, int $count): array => array_map(fn (int $i): string => "$name$i", range(1, $count));
foreach ([
    'words' => [array_fill_keys($many('a', 150), []), array_fill_keys($many('b', 60), [])],
    'spellings' => [['Jelinek' => $many('a', 6)], ['Jelinek' => $many('b', 6)]],
] as $what => [$stored, $words]) {
    try {
        $list->merge($long($stored), $long($words), []);
        check("too many $what are refused, not left out", true, false);
    } catch (InvalidArgumentException) {
    }
}
echo "All good\n";
