<?php
// Run with: php tests/php/transcriptController.php    What the browser gets to know about a transcript it wants to store
declare(strict_types=1);
namespace OCP { interface IRequest {} }
namespace OCP\AppFramework { class Controller { public function __construct(string $app, \OCP\IRequest $request) {} } }
namespace OCP\AppFramework\Http { class JSONResponse { public function __construct(public array $data, public int $status = 200) {} } }
namespace OCP\AppFramework\Http\Attribute { #[\Attribute] class NoAdminRequired {} }
namespace OCP\Files\Lock { interface ILock {} interface ILockManager {} class LockContext {} }
namespace OCP\Files\Storage { interface ISharedStorage {} }
namespace OCP\Lock { class LockedException extends \Exception {} }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Service { class TextSessions {} }
namespace {
    require __DIR__ . '/stubs/nextcloud.php';
    require REPO . '/lib/Service/Shares.php';
    require REPO . '/lib/Controller/TranscriptController.php';

    class Transcript implements OCP\Files\File {
        public bool $mayChange = true; public bool $isLocked = false; public array $asked = [];
        public function getPath(): string { return '/emma/files/Projekte/Budget.md'; }
        public function getEtag(): string { $this->asked[] = 'etag'; return 'abc'; }
        public function getContent(): string { $this->asked[] = 'content'; return $this->isLocked ? throw new OCP\Lock\LockedException() : $this->content; }
        public string $content = "# Büdget\n"; public int $size = 9;
        public function getSize(): int { return $this->size; }
        public function isUpdateable(): bool { return $this->mayChange; }
        /** null: no share. As RecordingController::mayDownload() asks for it */
        public ?bool $download = null;
        public function getStorage(): object { return new class($this->download) {
            public function __construct(private ?bool $download) {}
            public function instanceOfStorage(string $class): bool { return $this->download !== null; }
            public function getShare(): object { return $this; }
            public function getAttributes(): object { return $this; }
            public function getAttribute(string $scope, string $key): ?bool { return $this->download; }
        }; }
    }
    $file = new Transcript();
    $files = new class($file) implements OCP\Files\IRootFolder {
        public function __construct(private $file) {}
        public function getUserFolder(string $user) { return $this; }
        public function getFirstNodeById(int $id): ?object { return [7 => $this->file, 8 => new stdClass()][$id] ?? null; }
        public function getRelativePath(string $path): string { return substr($path, strlen('/emma/files')); }
    };
    $make = fn () => new OCA\Scribe\Controller\TranscriptController(new class implements OCP\IRequest {}, $files, new class implements OCP\Files\Lock\ILockManager {}, new OCA\Scribe\Service\TextSessions(), new class implements Psr\Log\LoggerInterface { public function warning($m, array $c = []) {} public function debug($m, array $c = []) {} }, 'emma');
    $show = function (int $id) use ($make): array { $answer = $make()->show($id); return [$answer->status, $answer->data]; };

    check('where it is now, and what stands there', [200, ['path' => 'Projekte/Budget.md', 'etag' => 'abc', 'content' => "# Büdget\n"]], $show(7));
    check('the etag comes first: it must not belong to something newer than the content', ['etag', 'content'], $file->asked);
    check('nobody else learns whether there is such a file', [[404, []], [404, []]], [$show(9), $show(8)]);
    $file->isLocked = true;
    check('somebody is writing it right now', [423, []], $show(7));
    $file->mayChange = false;
    check('not for whoever may only read it: maybe they must not download it', [404, []], $show(7));
    [$file->isLocked, $file->mayChange] = [false, true];
    $file->download = true;
    check('a share that may be changed and downloaded', 200, $show(7)[0]);
    $file->download = false;
    $hidden = [200, ['path' => 'Projekte/Budget.md', 'etag' => 'abc', 'content' => null]];
    check('a share that may be changed, but not downloaded, does not give away its content, and says so', $hidden, $show(7));
    $file->download = null;
    $file->content = "B\xfcdget"; // JSONResponse::render() would throw, outside of every middleware
    check('no UTF-8: the same answer', $hidden, $show(7));
    [$file->content, $file->size, $file->asked] = ['x', 5_000_001, []];
    check('larger than any transcript: the same, and it is not even read', [$hidden, ['etag']], [$show(7), $file->asked]);
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
