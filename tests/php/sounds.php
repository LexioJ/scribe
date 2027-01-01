<?php
// Run with: php tests/php/sounds.php    Which sound recordings belong to a transcript, and what may be done with them?
declare(strict_types=1);
namespace OCP { interface IRequest {} interface IUser {} }
namespace OCP\AppFramework { class Controller { public function __construct(string $app, \OCP\IRequest $request) {} } }
namespace OCP\AppFramework\Http { class JSONResponse { public function __construct(public array $data, public int $status = 200) {} } }
namespace OCP\AppFramework\Http\Attribute { #[\Attribute] class NoAdminRequired {} }
namespace OCP\EventDispatcher { class Event {} interface IEventListener {} }
namespace OCP\Files { interface Folder {} }
namespace OCP\Files\Cache { interface ICacheEvent {} class CacheEntriesRemovedEvent extends \OCP\EventDispatcher\Event { public function __construct(private array $ids) {} public function getCacheEntryRemovedEvents(): array { return array_map(fn ($id) => new class($id) implements ICacheEvent { public function __construct(private int $id) {} public function getFileId(): int { return $this->id; } }, $this->ids); } } }
namespace OCP\Files\Storage { interface ISharedStorage {} }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Db {
    /** The table in memory, with the unique index of the real one */
    class SoundMapper {
        public array $rows = []; public array $existing = []; public bool $isAway = false; private int $next = 1;
        private function find(string $field, int $id): array { if ($this->isAway) throw new \RuntimeException('The database is away'); return array_values(array_filter($this->rows, fn ($e) => $e->{"get$field"}() === $id)); }
        public function findByText(int $id): array { return $this->find('TextId', $id); }
        public function findBySound(int $id): array { return $this->find('SoundId', $id); }
        public function insert(Sound $e): Sound { foreach ($this->rows as $r) if ([$r->getTextId(), $r->getSoundId()] === [$e->getTextId(), $e->getSoundId()]) throw new \OCP\DB\Exception(); $e->id = $this->next++; $this->rows[] = $e; return $e; }
        public function deleteGone(array $ids): void { if ($this->isAway) throw new \RuntimeException('The database is away'); $gone = array_diff($ids, $this->existing); $this->rows = array_values(array_filter($this->rows, fn ($e) => !in_array($e->getTextId(), $gone, true) && !in_array($e->getSoundId(), $gone, true))); }
        public function deleteByUser(string $u): void { $this->rows = array_values(array_filter($this->rows, fn ($e) => $e->getUserId() !== $u)); }
    }
}
namespace {
    require __DIR__ . '/stubs/nextcloud.php';
    foreach (['Service/Shares', 'Db/Sound', 'Service/SoundsService', 'Controller/SoundController', 'Listener/FilesRemovedListener'] as $file) require REPO . "/lib/$file.php";

    use OCA\Scribe\Db\Sound;

    class Entry implements OCP\Files\File {
        public bool $canChange = true, $canDelete = true, $canRead = true; public ?bool $download = null; public int $modified = 1000;
        public function __construct(public int $id, public string $path, public string $owner, public Files $all) {}
        public function getId(): int { return $this->id; } public function getPath(): string { return $this->path; } public function getName(): string { return basename($this->path); }
        public function getMimeType(): string { return ['md' => 'text/markdown', 'webm' => 'video/webm', 'm4a' => 'audio/mp4', 'txt' => 'text/plain'][pathinfo($this->path, PATHINFO_EXTENSION)]; }
        public function isReadable(): bool { return $this->canRead; } public function isUpdateable(): bool { return $this->canChange; } public function isDeletable(): bool { return $this->canDelete; }
        public function getMTime(): int { return $this->modified; }
        public function getOwner(): object { return new class($this->owner) implements OCP\IUser { public function __construct(private string $u) {} public function getUID(): string { return $this->u; } }; }
        public function getParent(): object { return new class($this) { public function __construct(private Entry $e) {} public function getDirectoryListing(): array { return array_values(array_filter($this->e->all->files, fn ($f) => dirname($f->path) === dirname($this->e->path))); } }; }
        public function getStorage(): object { return new class($this->download) { public function __construct(private ?bool $d) {} public function instanceOfStorage(string $c): bool { return $this->d !== null; } public function getShare() { return $this; } public function getAttributes() { return $this; } public function getAttribute(string $s, string $k): ?bool { return $this->d; } }; }
    }
    /** Files by ID, and who else sees them */
    class Files implements OCP\Files\IRootFolder {
        public array $files = [], $shared = [];
        public function add(int $id, string $name, string $owner = 'anna'): Entry { return $this->files[$id] = new Entry($id, "/$owner/files/Scribe/$name", $owner, $this); }
        public function getUserFolder(string $u) { return new class($this, $u) implements OCP\Files\Folder {
            public function __construct(private Files $all, private string $u) {}
            public function getFirstNodeById(int $id): ?Entry { $f = $this->all->files[$id] ?? null; return $f && ($f->owner === $this->u || in_array($id, $this->all->shared[$this->u] ?? [], true)) ? $f : null; }
            public function getRelativePath(string $p): string { return substr($p, strpos($p, '/files') + 6); }
        }; }
    }
    class Log implements Psr\Log\LoggerInterface { public array $lines = []; public function warning($m, array $c = []) { $this->lines[] = $m; } public function debug($m, array $c = []) {} }
    $new = function (): array { $files = new Files(); $table = new OCA\Scribe\Db\SoundMapper(); $log = new Log(); $files->add(7, 'Jour fixe.md'); $files->add(8, 'Jour fixe.webm'); return [$files, $table, new OCA\Scribe\Service\SoundsService($table, $files, $log), $log]; };
    /** [ID, renamed, deleted] */
    $short = fn (?array $answer) => $answer === null ? null : array_map(fn ($s) => [$s['fileId'], $s['mayRename'], $s['mayDelete']], $answer['sounds']);
    $rows = fn ($table) => array_map(fn ($e) => [$e->getUserId(), $e->getTextId(), $e->getSoundId(), $e->getKind()], $table->rows);

    echo "-- a recording\n";
    [$files, $table, $sounds] = $new();
    check('is linked', true, $sounds->link('anna', 7, 8, Sound::RECORDED));
    check('… also if it is told twice', [true, [['anna', 7, 8, 0]]], [$sounds->link('anna', 7, 8, Sound::RECORDED), $rows($table)]);
    check('found with its path', ['sounds' => [['fileId' => 8, 'path' => 'Scribe/Jour fixe.webm', 'isImport' => false, 'mayRename' => true, 'mayDelete' => true]], 'guesses' => [], 'hasNone' => false], $sounds->list('anna', 7));
    $files->files[7]->path = '/anna/files/Projekte/Budget.md'; $files->files[8]->path = '/anna/files/Ton/Alt.webm';
    check('other names and folders do no harm', 'Ton/Alt.webm', $sounds->list('anna', 7)['sounds'][0]['path']);
    $files->files[8]->canChange = $files->files[8]->canDelete = false;
    check('only what Nextcloud allows', [[8, false, false]], $short($sounds->list('anna', 7)));
    $files->add(9, 'Jour fixe (2).webm');
    $sounds->link('anna', 7, 9, Sound::RECORDED);
    check('a dictation that went on has two, in their order', [8, 9], array_column($sounds->list('anna', 7)['sounds'], 'fileId'));
    unset($files->files[8]);
    check('one in the trash is not told', [9], array_column($sounds->list('anna', 7)['sounds'], 'fileId'));
    check('no such transcript', null, $sounds->list('anna', 77));

    echo "\n-- a file of the user's own\n";
    [$files, $table, $sounds] = $new();
    $files->add(5, 'Interview.m4a');
    $sounds->link('anna', 7, 5, Sound::IMPORTED);
    check('is neither renamed nor deleted', [[5, false, false]], $short($sounds->list('anna', 7)));
    check('and Scribe knows that it is one', true, $sounds->list('anna', 7)['sounds'][0]['isImport']);

    echo "\n-- what cannot be linked\n";
    [$files, $table, $sounds] = $new();
    $files->add(5, 'Liste.txt'); $files->add(6, 'Fremd.webm', 'ben'); $files->add(4, 'Fremd.md', 'ben');
    check('text as sound, no sound, a file of somebody else, a text of somebody else, no transcript', [false, false, false, false, false],
        [$sounds->link('anna', 7, 5, Sound::RECORDED), $sounds->link('anna', 7, 99, Sound::RECORDED), $sounds->link('anna', 7, 6, Sound::RECORDED), $sounds->link('anna', 4, 8, Sound::RECORDED), $sounds->link('anna', 5, 8, Sound::RECORDED)]);
    $files->files[7]->canChange = false;
    check('whoever may only read the transcript', false, $sounds->link('anna', 7, 8, Sound::RECORDED));
    check('nothing is stored', [], $rows($table));

    echo "\n-- other people\n";
    [$files, $table, $sounds] = $new();
    $sounds->link('anna', 7, 8, Sound::RECORDED);
    $files->shared['ben'] = [7];
    check('whoever got only the text is not told about the sound', ['sounds' => [], 'guesses' => [], 'hasNone' => false], $sounds->list('ben', 7));
    $files->shared['ben'] = [7, 8];
    check('with both they know it, but it is not theirs', [[8, false, false]], $short($sounds->list('ben', 7)));
    $files->files[8]->download = false;
    check('not if they may not download it', [], $sounds->list('ben', 7)['sounds']);

    echo "\n-- a second transcript of the same sound\n";
    [$files, $table, $sounds, $log] = $new();
    $sounds->link('anna', 7, 8, Sound::RECORDED);
    $files->add(10, 'Jour fixe (improved).md');
    $sounds->copy(7, 10);
    check('has it as well, and it is not deleted with one of them', [[[8, true, false]], [[8, true, false]]], [$short($sounds->list('anna', 7)), $short($sounds->list('anna', 10))]);
    unset($files->files[7]);
    check('… but with the last one', [[8, true, true]], $short($sounds->list('anna', 10)));
    $table->isAway = true;
    $sounds->copy(7, 11);
    check('the more accurate text does not fail because of it', 1, count($log->lines));

    echo "\n-- recordings made before\n";
    [$files, $table, $sounds] = $new();
    check('the sound with the same name is only a guess', ['sounds' => [], 'guesses' => [['fileId' => 8, 'path' => 'Scribe/Jour fixe.webm', 'isImport' => false, 'mayRename' => false, 'mayDelete' => false, 'modified' => 1000]], 'hasNone' => false], $sounds->list('anna', 7));
    check('and nothing is stored for that', [], $rows($table));
    $files->add(9, 'Jour fixe (2).webm'); $files->add(12, 'Jour fixe mit Ben.webm');
    check('… or with a number, but no other name', [8, 9], array_column($sounds->list('anna', 7)['guesses'], 'fileId'));
    $files->add(11, 'Jour fixe (2).md');
    check('none if another transcript fits as well, for neither of them', [[], []], [$sounds->list('anna', 7)['guesses'], $sounds->list('anna', 11)['guesses']]);
    $files->files[11]->owner = 'ben'; $files->shared['anna'] = [11];
    check('… also if somebody has shared that one', [], $sounds->list('anna', 7)['guesses']);
    unset($files->files[9], $files->files[11]);
    $sounds->link('anna', 7, 8, Sound::GUESSED);
    check('remembered, it is still a guess: neither renamed nor deleted', [[8, false, false]], $short($sounds->list('anna', 7)));
    $files->files[7]->path = '/anna/files/Scribe/Budget.md';
    check('… and found with another title as well', [[8, false, false]], $short($sounds->list('anna', 7)));
    $files->files[7]->path = '/anna/files/Scribe/Jour fixe.md'; $table->rows = [];
    $files->add(10, 'Montag.md');
    $sounds->link('anna', 10, 8, Sound::RECORDED);
    check('none if it belongs to another transcript, whatever that is called', [], $sounds->list('anna', 7)['guesses']);
    [$files, $table, $sounds] = $new();
    $files->shared['ben'] = [7, 8];
    check('none for others', [], $sounds->list('ben', 7)['guesses']);
    unset($files->files[8]);
    check('none without such a file', [], $sounds->list('anna', 7)['guesses']);

    [$files, $table, $sounds] = $new();
    unset($files->files[8]);
    $files->shared['ben'] = [7];
    check('certainly none: said only to whoever owns the transcript', [true, false], [$sounds->list('anna', 7)['hasNone'], $sounds->list('ben', 7)['hasNone']]);

    echo "\n-- files and accounts that are gone\n";
    [$files, $table, $sounds, $log] = $new();
    $sounds->link('anna', 7, 8, Sound::RECORDED);
    $files->add(20, 'b.md', 'ben'); $files->add(21, 'b.webm', 'ben');
    $sounds->link('ben', 20, 21, Sound::RECORDED);
    $calls = (new World())->documents;
    $remove = fn (int ...$ids) => (new OCA\Scribe\Listener\FilesRemovedListener($calls, $sounds, $log))->handle(new OCP\Files\Cache\CacheEntriesRemovedEvent($ids));
    $table->existing = [7, 8, 20, 21];
    $remove(8);
    check('moved to a team folder: still there', 2, count($rows($table)));
    $table->existing = [7, 20, 21];
    $remove(8);
    check('the sound was deleted', [['ben', 20, 21, 0]], $rows($table));
    $table->existing = [21];
    $remove(20);
    check('the text was deleted', [], $rows($table));
    $table->isAway = true;
    $remove(1);
    check('nobody is kept from deleting files', 1, count($log->lines));
    [$files, $table, $sounds] = $new();
    $sounds->link('anna', 7, 8, Sound::RECORDED); $sounds->deleteAllOf('ben'); $n = count($table->rows); $sounds->deleteAllOf('anna');
    check('goes with the account, and only with that one', [1, 0], [$n, count($table->rows)]);

    echo "\n-- the answers\n";
    [$files, $table, $sounds] = $new();
    $page = new OCA\Scribe\Controller\SoundController(new class implements OCP\IRequest {}, $sounds, 'anna');
    check('200 and 404', [200, 404, 200, 404], [$page->add(7, 8, 'recorded')->status, $page->add(7, 99, 'recorded')->status, $page->index(7)->status, $page->index(99)->status]);
    check('a kind nobody knows, or none', [400, 400, 1], [$page->add(7, 8, 'other')->status, $page->add(7, 8)->status, count($table->rows)]);
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
