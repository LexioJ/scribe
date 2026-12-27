<?php
// Run with: php tests/php/callNotes.php    Who may work on the notes of a call, and for how long?
declare(strict_types=1);
require __DIR__ . '/stubs/nextcloud.php';

$state = fn (string $text): array => ['suggestions' => [['kind' => 'decision', 'text' => $text, 'person' => '', 'at' => 1]], 'handled' => [], 'sent' => [], 'changes' => []];

echo "-- somebody helps\n";
$w = new World();
$id = $w->open('all');
check('Ben is invited', ['id' => $id, 'by' => 'Anna', 'canJoin' => true], $w->service->findRunning('abc', 'ben'));
check('he sees nothing before he joins', 'unknown', attempt(fn () => $w->service->read($id, 'ben')));
check('joining opens the document', [7, 'Budgetrunde', 60], array_values($w->service->join($id, 'ben')));
$w->service->join($id, 'ben');
check('he can edit it, with one share', [true, ['ben' => ['ocinternal:1']]], [$w->shares->canEdit('ben'), $w->service->read($id, 'ben')->readHelpers()]);
check('Cara is not in the conversation', 'unknown', attempt(fn () => $w->service->join($id, 'cara')));
$version = $w->service->read($id, 'ben')->getVersion();
check('of two changes the first one counts', [true, false], [$w->service->write($id, 'ben', $version, $state('one')), $w->service->write($id, 'anna', $version, $state('two'))]);
$last = $w->announce('none');
check('taken back: Anna gets what the others have done', $state('one'), $last['state']);
check('… Ben is out', [false, [], 'unknown', null], [$w->shares->canEdit('ben'), $w->shares->all, attempt(fn () => $w->service->read($id, 'ben')), $w->service->findRunning('abc', 'ben')]);
check('… nothing is left', null, $w->service->read($id, 'anna')->readState());
check('… and nothing can be written', 'unknown', attempt(fn () => $w->service->write($id, 'anna', 9, $state('three'))));

echo "\n-- after the end\n";
$w = new World();
$id = $w->open('all');
$w->service->join($id, 'ben');
$w->announce('all', true);
$w->now += 20 * 3600; // the next morning
$w->rooms->roles['cara'] = 'member'; // opens the link of the public conversation now
check('Ben can still finish his corrections', [true, true], [$w->shares->canEdit('ben'), is_object(attempt(fn () => $w->service->read($id, 'ben')))]);
check('and Scribe still tells him about the bot', [true, false], [$w->service->isHelping('abc', 'ben'), $w->service->isHelping('abc', 'cara')]);
check('Cara comes too late', [null, 'unknown', 'unknown', false], [
    $w->service->findRunning('abc', 'cara'), attempt(fn () => $w->service->join($id, 'cara')), attempt(fn () => $w->service->read($id, 'cara')), $w->shares->canEdit('cara')]);
$w->now += 4 * 3600;
$w->service->cleanUp();
check('a day later everything is deleted', [], $w->table->rows);

echo "\n-- whoever writes is no moderator any more\n";
$w = new World();
$id = $w->open('moderators');
$w->rooms->roles['ben'] = 'moderator';
$w->service->join($id, 'ben');
$w->rooms->roles['anna'] = 'member';
$w->now += 90;
check('signs of life still count', $id, $w->open('moderators'));
check('more people cannot be invited', 'unknown', attempt(fn () => $w->announce('all')));
check('a second document neither', 'unknown', attempt(fn () => $w->announce('none', false, 8)));
unset($w->rooms->roles['ben']);
$w->announce('moderators');
check('who was removed from the conversation cannot edit any more', false, $w->shares->canEdit('ben'));
check('the invitation can be taken back', ['id' => $id, 'state' => null], $w->announce('none'));

echo "\n-- nobody may share outside of groups\n";
$w = new World();
$id = $w->open('all');
$w->shares->refuses = 'Sharing is only allowed with group members';
check('Ben gets to know that', 'refused', attempt(fn () => $w->service->join($id, 'ben')));
check('and cannot change what the others see', 'unknown', attempt(fn () => $w->service->write($id, 'ben', 1, $state('x'))));

echo "\n-- shares of others are left alone\n";
$w = new World();
$id = $w->open('all');
$w->shares->createShare($w->shares->newShare()->setSharedWith('ben')->setSharedBy('anna')->setPermissions(1));
check('only for reading: Ben cannot help', 'refused', attempt(fn () => $w->service->join($id, 'ben')));
$w->announce('none');
check('her own share is still there', 1, count($w->shares->all));

echo "\n-- at the same moment\n";
$w = new World();
$id = $w->open('all');
$requests = [new Fiber(fn () => $w->service->join($id, 'ben')), new Fiber(fn () => $w->service->join($id, 'ben'))];
foreach ($requests as $request) $request->start();
foreach ($requests as $request) $request->resume();
$w->announce('none');
check('Ben has sent his request twice', false, $w->shares->canEdit('ben'));
foreach ([false, true] as $isFinished) {
    $w = new World();
    $id = $w->open('all');
    $request = new Fiber(fn () => attempt(fn () => $w->service->join($id, 'ben')));
    $request->start();
    $w->announce('none', $isFinished);
    $request->resume();
    check('Ben joins while the invitation is taken back' . ($isFinished ? ', and the transcript is finished' : ''), ['unknown', false], [$request->getReturn(), $w->shares->canEdit('ben')]);
}

echo "\n-- two documents of one person in one conversation\n";
$w = new World();
$id = $w->open('all');
$w->service->join($id, 'ben');
$second = $w->announce('none', false, 8)['id'];
check('do not get in the way of each other', [$id, $second], [$w->open('all'), $w->announce('none', false, 8)['id']]);
$w->announce('none');
check('and are taken back one by one', false, $w->shares->canEdit('ben'));
$w->service->remove('abc', 'anna', 8);
check('removed', [$id], array_keys($w->table->rows));

echo "\n-- names of users can be numbers\n";
$w = new World();
$w->rooms->roles['123'] = 'member';
$id = $w->open('all');
$w->service->join($id, '123');
$w->service->join($id, 'ben');
check('can edit', [true, ['123', 'ben']], [$w->shares->canEdit('123'), array_map(strval(...), array_keys($w->service->read($id, '123')->readHelpers()))]);
$w->announce('none');
check('taken back', [], $w->shares->all);
echo $failed ? "\n$failed failed\n" : "\nall good\n";
exit($failed ? 1 : 0);
