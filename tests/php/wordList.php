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
echo "All good\n";
