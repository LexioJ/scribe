<?php
// Run with: php tests/php/callDocuments.php    Which documents of a conversation does the list show, and to whom?
declare(strict_types=1);
require __DIR__ . '/stubs/nextcloud.php';

/** Anna writes down a call: the document is in the chat before the first word */
function writeDown(World $w, int $fileId, string $name, int $seconds, string $user = 'anna', string $token = 'abc'): void {
    $w->homes->files[$user][$fileId] = "Scribe/$name.md";
    $w->shares->shareInChat($fileId, $user, $token);
    $w->documents->remember($token, $user, $fileId, $w->now, true);
    $w->now += $seconds;
    $w->documents->remember($token, $user, $fileId, $w->now - $seconds, false);
    $w->now += 3600;
}
function makeMinutes(World $w, int $transcriptId, int $fileId, string $name, string $user = 'anna'): ?array {
    $w->homes->files[$user][$fileId] = "Scribe/$name.docx";
    return $w->documents->addMinutes($user, $transcriptId, $fileId);
}
$list = fn (World $w, string $user, int $offset = 0): array => $w->documents->list('abc', $user, $offset);
/** [title, seconds, by, [kind of the document => stands in the chat]] */
$short = fn (array $answer): array => array_map(fn ($c) => [$c['title'], $c['seconds'], $c['by'], array_map(fn ($d) => [$d['kind'], $d['isInChat']], $c['documents'])], $answer['transcripts']);
function newWorld(): World { $w = new World(); $w->homes->files = ['anna' => [], 'ben' => [], 'cara' => []]; $w->rooms->roles = ['anna' => 'moderator', 'ben' => 'member', 'cara' => 'moderator']; return $w; }

echo "-- one call\n";
$w = newWorld();
check('nothing yet', ['transcripts' => [], 'next' => null], $list($w, 'anna'));
$start = $w->now;
writeDown($w, 7, 'Jour fixe', 2520);
check('Anna sees her transcript', [
    'id' => 7, 'title' => 'Jour fixe', 'started' => $start, 'seconds' => 2520, 'isRunning' => false, 'by' => null,
    'documents' => [['fileId' => 7, 'kind' => 'transcript', 'title' => 'Jour fixe', 'isInChat' => true, 'isOwn' => true, 'path' => 'Scribe/Jour fixe.md']],
], $list($w, 'anna')['transcripts'][0]);
check('Ben sees it as well, from Anna and without its path', [
    'id' => 7, 'title' => 'Jour fixe', 'started' => $start, 'seconds' => 2520, 'isRunning' => false, 'by' => 'Anna',
    'documents' => [['fileId' => 7, 'kind' => 'transcript', 'title' => 'Jour fixe', 'isInChat' => true, 'isOwn' => false]],
], $list($w, 'ben')['transcripts'][0]);
check('Dora is not in the conversation', [], $list($w, 'dora')['transcripts']);
check('nobody sees it in another conversation', [], $w->documents->list('xyz', 'anna')['transcripts']);

echo "\n-- minutes\n";
check('Scribe knows where they belong', ['token' => 'abc', 'name' => 'Conversation abc'], makeMinutes($w, 7, 8, 'Protokoll Jour fixe'));
check('Anna sees them, Ben does not', [
    [['Jour fixe', 2520, null, [['transcript', true], ['minutes', false]]]], [['Jour fixe', 2520, 'Anna', [['transcript', true]]]],
], [$short($list($w, 'anna')), $short($list($w, 'ben'))]);
$share = $w->shares->shareInChat(8, 'anna', 'xyz');
check('in another chat they are not here', [['transcript', true]], $short($list($w, 'ben'))[0][3]);
$share = $w->shares->shareInChat(8, 'anna', 'abc');
check('once they stand in the chat, Ben sees them', [['transcript', true], ['minutes', true]], $short($list($w, 'ben'))[0][3]);
unset($w->shares->all[$share]);
check('and not any more after the message was deleted', [['transcript', true]], $short($list($w, 'ben'))[0][3]);
$w->homes->files['cara'][7] = 'Talk/Jour fixe.md';
check('minutes of somebody else belong to no call', null, makeMinutes($w, 7, 9, 'Protokoll von Cara', 'cara'));
check('neither do those of a dictation', null, makeMinutes($w, 77, 78, 'Protokoll Diktat'));
unset($w->rooms->roles['anna']);
check('whoever has left the conversation cannot share there', null, makeMinutes($w, 7, 10, 'Protokoll danach'));

echo "\n-- several meetings\n";
$w = newWorld();
writeDown($w, 11, 'Montag', 600);
writeDown($w, 12, 'Dienstag', 1200, 'cara');
writeDown($w, 13, 'Mittwoch', 1800);
check('the latest one comes first', [['Mittwoch', 1800, null], ['Dienstag', 1200, 'Cara'], ['Montag', 600, null]], array_map(fn ($c) => array_slice($c, 0, 3), $short($list($w, 'anna'))));
for ($i = 14; $i < 34; $i++) writeDown($w, $i, "Termin $i", 60);
$pages = [$list($w, 'anna'), $list($w, 'anna', 10), $list($w, 'anna', 20)];
check('ten at a time', [[10, 10, 'Termin 33'], [10, 20, 'Termin 23'], [3, null, 'Mittwoch']], array_map(fn ($p) => [count($p['transcripts']), $p['next'], $p['transcripts'][0]['title']], $pages));
for ($i = 24; $i < 34; $i++) unset($w->homes->files['anna'][$i]); // the latest ten are in the trash
$first = $list($w, 'ben');
check('hidden ones do not hide the others', [10, 20, 'Termin 23'], [count($first['transcripts']), $first['next'], $first['transcripts'][0]['title']]);
unset($w->homes->files['anna'][22]);
$first = $list($w, 'ben');
$titles = array_column($first['transcripts'], 'title');
check('… and do not make a page shorter', ['Termin 23', 'Termin 21', 'Termin 14', 'Mittwoch', 21], [$titles[0], $titles[1], $titles[8], $titles[9], $first['next']]);
$w->homes->files['anna'] = [];
$w->homes->files['cara'] = [];
check('nothing at all is found quickly', ['transcripts' => [], 'next' => null], $list($w, 'ben'));

echo "\n-- the page of Scribe\n";
$w = newWorld();
check('nobody has written down a call', [], $w->documents->ownTranscripts('anna'));
writeDown($w, 11, 'Montag', 600);
writeDown($w, 12, 'Dienstag', 1200, 'cara');
writeDown($w, 13, 'Mittwoch', 1800, 'anna', 'xyz');
makeMinutes($w, 13, 14, 'Protokoll Mittwoch');
check('knows which of the own transcripts come from calls, the latest first', [13, 11], $w->documents->ownTranscripts('anna'));

echo "\n-- while it is written\n";
$w = newWorld();
$w->homes->files['anna'][7] = 'Scribe/Budgetrunde.md';
$w->announce('none');
$w->shares->shareInChat(7, 'anna', 'abc');
check('Ben sees that it is running', [60, true], array_values(array_intersect_key($list($w, 'ben')['transcripts'][0], ['isRunning' => 1, 'seconds' => 1])));
$w->now += 30;
$w->announce('none', true);
check('and that it is finished', false, $list($w, 'ben')['transcripts'][0]['isRunning']);
$w->announce('none', false, 8);
$w->service->remove('abc', 'anna', 8);
check('without a word there is nothing', [7], array_column($w->documentTable->rows, 'fileId'));
$w->documents->forgetConversation('abc'); // deleted during the call
$w->announce('none', true);
check('nothing comes back after the conversation was deleted', [], $w->documentTable->rows);
$w->service->remove('abc', 'anna', 7);
$w->announce('none', true);
$w->now += 40 * 3600;
$w->service->cleanUp();
check('the list outlives the notes', [[], 1], [$w->table->rows, count($list($w, 'anna')['transcripts'])]);

echo "\n-- files that are gone\n";
$w = newWorld();
writeDown($w, 7, 'Jour fixe', 60);
makeMinutes($w, 7, 8, 'Protokoll Jour fixe');
$w->shares->shareInChat(8, 'anna', 'abc');
$home = $w->homes->files['anna'];
$w->homes->files['anna'] = [];
check('in the trash: not shown', [], $list($w, 'anna')['transcripts']);
$w->homes->files['anna'] = $home;
check('taken out again: shown', 1, count($list($w, 'anna')['transcripts']));
$w->documentTable->existing = [7, 8];
$w->documents->forgetFiles([7]);
check('moved to another storage: still there', 2, count($w->documentTable->rows));
$w->documentTable->existing = [8];
unset($w->homes->files['anna'][7]);
$w->documents->forgetFiles([5, 7]);
check('without the transcript the minutes stay, for everybody', [
    [['Protokoll Jour fixe', 60, null, [['minutes', true]]]], [['Protokoll Jour fixe', 60, 'Anna', [['minutes', true]]]],
], [$short($list($w, 'anna')), $short($list($w, 'ben'))]);
$w->documents->forgetConversation('xyz');
check('another conversation was deleted', 1, count($w->documentTable->rows));
$w->documents->forgetConversation('abc');
check('this conversation was deleted', [], $w->documentTable->rows);

echo "\n-- accounts\n";
$w = newWorld();
writeDown($w, 7, 'Jour fixe', 60);
writeDown($w, 8, 'Budgetrunde', 60, 'cara');
unset($w->homes->files['cara']);
check('one that cannot be read does not hide the others', ['Jour fixe'], array_column($list($w, 'ben')['transcripts'], 'title'));
$w->documents->deleteAllOf('cara');
check('deleted', ['anna'], array_column($w->documentTable->rows, 'userId'));
$w->documents->remember('abc', 'cara', 7, $w->now, true);
check('somebody else cannot take over a document', ['anna'], array_column($w->documentTable->rows, 'userId'));
echo $failed ? "\n$failed failed\n" : "\nall good\n";
exit($failed ? 1 : 0);
