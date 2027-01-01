<?php
declare(strict_types=1);
require __DIR__ . '/../../lib/Service/SpokenTo.php';

function check(string $what, mixed $expected, mixed $actual): void {
    if ($expected !== $actual) {
        echo "FAIL $what\nexpected: " . var_export($expected, true) . "\nactual:   " . var_export($actual, true) . "\n";
        exit(1);
    }
}

$rules = new OCA\Scribe\Service\SpokenTo();
// The same cases as for the live text in tests/js/spokenTo.test.js
['people' => $people, 'cases' => $cases] = json_decode(file_get_contents(__DIR__ . '/../spokenTo.json'), true);
foreach ($cases as $case) {
    [$name, $speaker, $expected] = $case;
    $text = $marked = preg_replace('/\[\[.*?\|(.*?)\]\]/u', '$1', $expected);
    foreach (array_reverse($rules->find($text, $speaker, $case[3] ?? $people)) as ['index' => $index, 'length' => $length, 'person' => $person]) {
        $marked = substr($marked, 0, $index) . "[[$person|" . substr($marked, $index, $length) . ']]' . substr($marked, $index + $length);
    }
    check($name, $expected, $marked);
}
$all = $rules->listMentioned(['Anna, kannst du das?', 'Danke, Anna. Ben, hast du noch etwas?'], 'Clara Huber', $people);
check('everybody only once in a section', [['Anna Berger'], ['Ben Wolf']], array_map(fn (array $found): array => array_column($found, 'person'), $all));
echo "All tests passed\n";
