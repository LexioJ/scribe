<?php
// Run with: php tests/php/notesState.php
declare(strict_types=1);
require __DIR__ . '/../../lib/Service/NotesState.php';
use OCA\Scribe\Service\NotesState;

$failed = 0;
function check(string $name, mixed $expected, mixed $actual): void {
    global $failed;
    if ($expected === $actual) { echo "ok   $name\n"; return; }
    $failed++;
    echo "FAIL $name\n  expected: " . var_export($expected, true) . "\n  actual:   " . var_export($actual, true) . "\n";
}
$note = ['kind' => 'task', 'text' => 'Angebote einholen', 'person' => 'Ben', 'at' => 12];
$state = ['suggestions' => [$note + ['id' => 'a1b2']], 'handled' => [[$note, array_merge($note, ['at' => null])]], 'sent' => [['now' => $note, 'then' => $note]], 'changes' => ['c3', 'd4'], 'isLate' => true, 'writing' => [['id' => 'e5', 'by' => 'Petra Wallner', 'kind' => 'task', 'person' => 'Ben', 'beat' => 3]]];

check('keeps what it knows', $state, NotesState::clean($state));
check('nothing yet', NotesState::EMPTY, NotesState::clean([]));
check('drops everything else', $state, NotesState::clean([
    'suggestions' => [$note + ['html' => '<b>', 'id' => 'a1b2']], 'handled' => $state['handled'], 'changes' => $state['changes'], 'isLate' => true,
    'writing' => [$state['writing'][0] + ['text' => 'half a sen']],
    'sent' => [['now' => $note, 'then' => $note, 'by' => 'x']], 'admin' => true,
]));
check('a note that is held back stays held back, and nothing else gets there', [true, false], array_map(fn ($is) => isset(NotesState::clean(['suggestions' => [$note + ['isHeld' => $is]]])['suggestions'][0]['isHeld']), [true, 'yes']));
check('times are numbers', 12.5, NotesState::clean(['suggestions' => [['at' => 12.5] + $note]])['suggestions'][0]['at']);

foreach ([
    'no object' => 'text',
    'nothing' => null,
    'an unknown kind' => ['suggestions' => [['kind' => 'secret'] + $note]],
    'a text that is none' => ['suggestions' => [['text' => ['x']] + $note]],
    'a time that is none' => ['suggestions' => [['at' => '1; DROP'] + $note]],
    'a missing person' => ['suggestions' => [['kind' => 'task', 'text' => 'x', 'at' => 1]]],
    'a note that is none' => ['suggestions' => ['x']],
    'a list that is none' => ['suggestions' => 'x'],
    'a list with names' => ['suggestions' => ['x' => $note]],
    'an empty group' => ['handled' => [[]]],
    'half of a message' => ['sent' => [['now' => $note]]],
    'an endless text' => ['suggestions' => [['text' => str_repeat('x', 6000)] + $note]],
    'an endless name' => ['suggestions' => [['person' => str_repeat('x', 300)] + $note]],
    'an endless list' => ['suggestions' => array_fill(0, 3000, $note)],
    'an id that is none' => ['suggestions' => [$note + ['id' => 7]]],
    'an endless id' => ['changes' => [str_repeat('x', 50)]],
    'an endless group' => ['handled' => [array_fill(0, 3000, $note)]],
    'a mark that is none' => ['isLate' => 'yes'],
    'somebody without a name' => ['writing' => [['by' => null] + $state['writing'][0]]],
    'somebody with an endless name' => ['writing' => [['by' => str_repeat('x', 300)] + $state['writing'][0]]],
    'somebody who writes an unknown kind' => ['writing' => [['kind' => 'secret'] + $state['writing'][0]]],
    'somebody without an id' => ['writing' => [['id' => ''] + $state['writing'][0]]],
    'a beat that is no number' => ['writing' => [['beat' => 'x'] + $state['writing'][0]]],
    'a message that is only text' => ['sent' => ['now']],
    'more than any meeting needs' => ['suggestions' => array_fill(0, 1000, ['text' => str_repeat('x', 4000)] + $note)],
    'more people than any call has' => ['writing' => array_fill(0, 200, $state['writing'][0])],
] as $what => $broken) {
    check("refuses $what", null, NotesState::clean($broken));
}
echo $failed ? "\n$failed failed\n" : "\nall good\n";
exit($failed ? 1 : 0);
