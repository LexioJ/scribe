<?php
// Small stand-ins for the parts of Nextcloud and Talk that the services about calls use. Services, entities and the state are the real files.
declare(strict_types=1);
namespace Psr\Log { interface LoggerInterface { public function warning($m, array $c = []); public function debug($m, array $c = []); } }
namespace OCP { class Constants { const PERMISSION_READ = 1; const PERMISSION_UPDATE = 2; const PERMISSION_SHARE = 16; } interface IUserManager { public function getDisplayName(string $uid): ?string; } }
namespace OCP\DB { class Exception extends \Exception { const REASON_UNIQUE_CONSTRAINT_VIOLATION = 7; public function __construct(private int $reason = 7) { parent::__construct('unique'); } public function getReason(): int { return $this->reason; } } class Types { const BIGINT = 'bigint'; const INTEGER = 'integer'; const SMALLINT = 'smallint'; } }
namespace OCP\AppFramework\Db {
    class DoesNotExistException extends \Exception {}
    /** As in Nextcloud: only changed fields are written */
    class Entity {
        public $id = null; private array $_updatedFields = [];
        protected function addType(string $f, string $t): void {}
        public function __call(string $method, array $args): mixed {
            $field = lcfirst(substr($method, 3));
            if (str_starts_with($method, 'get')) return $this->$field;
            if ($args[0] === $this->$field) return null;
            $this->_updatedFields[$field] = true;
            $this->$field = $args[0];
            return null;
        }
        public function getUpdatedFields(): array { return $this->_updatedFields; }
        public function resetUpdatedFields(): void { $this->_updatedFields = []; }
    }
    class QBMapper {}
}
namespace OCP\AppFramework\Utility { interface ITimeFactory { public function getTime(): int; } }
namespace OCP\Files { interface File { } interface IRootFolder { public function getUserFolder(string $u); } class NotPermittedException extends \Exception {} }
namespace OCP\Share { interface IShare { const TYPE_USER = 0; const TYPE_ROOM = 10; } interface IManager {} }
namespace OCP\Share\Exceptions { class ShareNotFound extends \Exception {} }
namespace OCA\Scribe\Service {
    class TalkRooms {
        const MODERATOR = 'moderator'; const MEMBER = 'member';
        public array $roles = [];
        public function roleOf(string $token, string $userId): ?string { return $this->roles[$userId] ?? null; }
        public function nameOf(string $token, string $userId): ?string { return $this->roleOf($token, $userId) === null ? null : "Conversation $token"; }
    }
}
namespace OCA\Scribe\Db {
    use OCP\AppFramework\Db\DoesNotExistException;
    /** The table in memory, with the conditions of the real swap() */
    class CallNotesMapper {
        public array $rows = []; private int $next = 1;
        private function entity(array $row): CallNotes { $e = new CallNotes(); foreach ($row as $k => $v) { $k === 'id' ? $e->id = $v : $e->{'set' . ucfirst($k)}($v); } $e->resetUpdatedFields(); return $e; }
        public function find(int $id): CallNotes { return isset($this->rows[$id]) ? $this->entity($this->rows[$id]) : throw new DoesNotExistException('gone'); }
        public function findByToken(string $token): array { return array_values(array_map($this->entity(...), array_filter($this->rows, fn ($r) => $r['token'] === $token))); }
        public function insert(CallNotes $e): CallNotes {
            $row = ['id' => $this->next++];
            foreach (['token', 'userId', 'fileId', 'audience', 'version', 'state', 'helpers', 'started', 'updated', 'ended', 'created'] as $f) $row[$f] = $e->{'get' . ucfirst($f)}();
            $this->rows[$row['id']] = $row; $e->id = $row['id']; return $e;
        }
        public function update(CallNotes $e): CallNotes { foreach (array_keys($e->getUpdatedFields()) as $f) if (isset($this->rows[$e->id])) $this->rows[$e->id][$f] = $e->{'get' . ucfirst($f)}(); return $e; }
        public function delete(CallNotes $e): CallNotes { unset($this->rows[$e->id]); return $e; }
        public function deleteCreatedBefore(int $t): void { $this->rows = array_filter($this->rows, fn ($r) => $r['created'] >= $t); }
        public function swap(CallNotes $n, string $column, ?string $value): bool {
            $row = $this->rows[$n->getId()] ?? null;
            if (!$row || $row['version'] !== $n->getVersion() || $row['audience'] !== $n->getAudience()) return false;
            $this->rows[$n->getId()] = [$column => $value, 'version' => $n->getVersion() + 1] + $row;
            return true;
        }
    }
    /** The table in memory, with the unique index of the real one */
    class CallDocumentMapper {
        public array $rows = []; private int $next = 1;
        /** Files that exist somewhere, also in the trash */
        public array $existing = [];
        private const FIELDS = ['token', 'userId', 'fileId', 'transcriptId', 'started', 'ended'];
        private function entity(array $row): CallDocument { $e = new CallDocument(); foreach (self::FIELDS as $f) $e->{'set' . ucfirst($f)}($row[$f]); $e->id = $row['id']; $e->resetUpdatedFields(); return $e; }
        /** @return list<CallDocument> */
        private function find(callable $is): array { return array_map($this->entity(...), array_values(array_filter($this->rows, $is))); }
        public function findTranscript(string $token, string $userId, int $fileId): ?CallDocument { return $this->find(fn ($r) => [$r['token'], $r['userId'], $r['fileId'], $r['transcriptId']] === [$token, $userId, $fileId, $fileId])[0] ?? null; }
        public function findOwnTranscript(string $userId, int $fileId): ?CallDocument { return $this->find(fn ($r) => [$r['userId'], $r['fileId'], $r['transcriptId']] === [$userId, $fileId, $fileId])[0] ?? null; }
        public function findOwnTranscripts(string $userId, int $limit): array {
            $own = array_filter($this->rows, fn ($r) => $r['userId'] === $userId && $r['fileId'] === $r['transcriptId']);
            usort($own, fn ($a, $b) => $b['started'] <=> $a['started']);
            return array_column(array_slice($own, 0, $limit), 'fileId');
        }
        public function findCalls(string $token, int $limit, int $offset): array {
            $started = [];
            foreach ($this->rows as $r) if ($r['token'] === $token) $started[$r['transcriptId']] = max($r['started'], $started[$r['transcriptId']] ?? 0);
            uksort($started, fn ($a, $b) => [$started[$b], $b] <=> [$started[$a], $a]);
            return array_slice(array_keys($started), $offset, $limit);
        }
        public function findByCalls(string $token, array $transcriptIds): array { return $this->find(fn ($r) => $r['token'] === $token && in_array($r['transcriptId'], $transcriptIds, true)); }
        public function insert(CallDocument $e): CallDocument {
            $row = ['id' => $this->next++];
            foreach (self::FIELDS as $f) $row[$f] = $e->{'get' . ucfirst($f)}();
            foreach ($this->rows as $r) if ([$r['fileId'], $r['token']] === [$row['fileId'], $row['token']]) throw new \OCP\DB\Exception();
            $this->rows[$row['id']] = $row; $e->id = $row['id']; return $e;
        }
        public function update(CallDocument $e): CallDocument { foreach (array_keys($e->getUpdatedFields()) as $f) $this->rows[$e->id][$f] = $e->{'get' . ucfirst($f)}(); return $e; }
        public function delete(CallDocument $e): CallDocument { unset($this->rows[$e->id]); return $e; }
        public function deleteGone(array $fileIds): void { $this->rows = array_filter($this->rows, fn ($r) => !in_array($r['fileId'], $fileIds, true) || in_array($r['fileId'], $this->existing, true)); }
        public function deleteByToken(string $token): void { $this->rows = array_filter($this->rows, fn ($r) => $r['token'] !== $token); }
        public function deleteByUser(string $userId): void { $this->rows = array_filter($this->rows, fn ($r) => $r['userId'] !== $userId); }
    }
}
namespace {
    const REPO = __DIR__ . '/../../..';
    require REPO . '/lib/Service/Failure.php';
    require REPO . '/lib/Db/CallNotes.php';
    require REPO . '/lib/Service/NotesState.php';
    require REPO . '/lib/Db/CallDocument.php';
    require REPO . '/lib/Service/CallDocumentsService.php';
    require REPO . '/lib/Service/CallNotesService.php';

    class Share implements OCP\Share\IShare {
        public $with, $by, $permissions, $id, $fileId = null, $type = 0;
        public function setNode($n) { $this->fileId = $n->getId(); return $this; } public function setShareType($t) { $this->type = $t; return $this; }
        public function getSharedWith() { return $this->with; }
        public function setSharedWith($u) { $this->with = $u; return $this; } public function setSharedBy($u) { $this->by = $u; return $this; }
        public function setPermissions($p) { $this->permissions = $p; return $this; } public function getFullId() { return "ocinternal:{$this->id}"; }
    }
    /** createShare() as in Nextcloud: look for an identical share, then insert. No lock, no unique index. */
    class Shares implements OCP\Share\IManager {
        public array $all = []; private int $next = 1; public ?string $refuses = null;
        public function newShare() { return new Share(); }
        public function createShare($s) {
            if ($this->refuses) throw new \Exception($this->refuses);
            foreach ($this->all as $other) if ($other->with === $s->with) throw new \Exception('Already shared');
            if (\Fiber::getCurrent()) \Fiber::suspend('between check and insert');
            $s->id = $this->next++;
            return $this->all[$s->getFullId()] = $s;
        }
        public function acceptShare($s, $u) { return $s; }
        public function getShareById($id) { return $this->all[$id] ?? throw new OCP\Share\Exceptions\ShareNotFound(); }
        public function deleteShare($s) { unset($this->all[$s->getFullId()]); }
        public function getSharesBy(string $userId, int $type, $node, bool $reshares, int $limit) { return array_values(array_filter($this->all, fn ($s) => $s->type === $type && $s->by === $userId && $s->fileId === $node->getId())); }
        /** Shared in a conversation, as the browser does it through Nextcloud's own interface */
        public function shareInChat(int $fileId, string $by, string $token): string { $s = $this->newShare()->setShareType(10)->setSharedWith($token)->setSharedBy($by)->setPermissions(1); $s->fileId = $fileId; $s->id = $this->next++; $this->all[$s->getFullId()] = $s; return $s->getFullId(); }
        public function canEdit(string $user): bool { foreach ($this->all as $s) if ($s->with === $user && $s->permissions & 2) return true; return false; }
    }
    class Node implements OCP\Files\File {
        public function __construct(private int $id, private bool $canEdit) {}
        public function getMimeType() { return 'text/markdown'; } public function isShareable() { return true; }
        public function isUpdateable() { return $this->canEdit; } public function getId() { return $this->id; } public function getName() { return 'Budgetrunde.md'; }
    }
    /** A public conversation: everybody can read the document, only its owner and those with a share can edit it */
    class Root implements OCP\Files\IRootFolder {
        public function __construct(private Shares $shares, private string $owner) {}
        public function getUserFolder(string $u) {
            return new class($this->shares, $u, $u === $this->owner) {
                public function __construct(private Shares $shares, private string $u, private bool $isOwner) {}
                public function getFirstNodeById(int $id) { return new Node($id, $this->isOwner || $this->shares->canEdit($this->u)); }
                public function getById(int $id) { return [$this->getFirstNodeById($id)]; }
            };
        }
    }
    /** The files of several people: user → id → path below the home */
    class Homes implements OCP\Files\IRootFolder {
        public array $files = [];
        public function getUserFolder(string $u) {
            if (!isset($this->files[$u])) throw new \Exception('No such user');
            return new class($this->files[$u], $u) {
                public function __construct(private array $files, private string $u) {}
                public function getFirstNodeById(int $id) {
                    if (!isset($this->files[$id])) return null;
                    return new class($id, "/{$this->u}/files/{$this->files[$id]}") implements OCP\Files\File {
                        public function __construct(private int $id, private string $path) {}
                        public function getId() { return $this->id; } public function getPath() { return $this->path; } public function getName() { return basename($this->path); }
                    };
                }
                public function getRelativePath(string $path) { return substr($path, strlen("/{$this->u}/files")); }
            };
        }
    }
    class World {
        public OCA\Scribe\Db\CallDocumentMapper $documentTable; public OCA\Scribe\Service\CallDocumentsService $documents; public Homes $homes;
        public OCA\Scribe\Db\CallNotesMapper $table; public OCA\Scribe\Service\TalkRooms $rooms; public Shares $shares; public OCA\Scribe\Service\CallNotesService $service; public int $now = 1_800_000_000; public array $log = [];
        public function __construct() {
            $this->table = new OCA\Scribe\Db\CallNotesMapper(); $this->rooms = new OCA\Scribe\Service\TalkRooms(); $this->shares = new Shares();
            $this->rooms->roles = ['anna' => 'moderator', 'ben' => 'member'];
            $world = $this;
            $time = new class($world) implements OCP\AppFramework\Utility\ITimeFactory { public function __construct(private $w) {} public function getTime(): int { return $this->w->now; } };
            $log = new class($world) implements Psr\Log\LoggerInterface { public function __construct(private $w) {} public function warning($m, array $c = []) { $this->w->log[] = $m; } public function debug($m, array $c = []) {} };
            $users = new class implements OCP\IUserManager { public function getDisplayName(string $u): ?string { return ucfirst($u); } };
            $this->documentTable = new OCA\Scribe\Db\CallDocumentMapper(); $this->homes = new Homes();
            $this->documents = new OCA\Scribe\Service\CallDocumentsService($this->documentTable, $this->table, $this->rooms, $this->homes, $this->shares, $users, $time, $log);
            $this->service = new OCA\Scribe\Service\CallNotesService($this->table, $this->rooms, new Root($this->shares, 'anna'), $this->shares, $users, $this->documents, $time, $log);
        }
        public function announce(string $audience, bool $isFinished = false, int $fileId = 7): array { return $this->service->announce('abc', 'anna', $fileId, 60, $audience, $isFinished); }
        public function open(string $audience): int { return $this->announce($audience)['id']; }
    }
    $failed = 0;
    function check(string $name, mixed $expected, mixed $actual): void {
        global $failed;
        $isOk = $expected === $actual;
        $failed += $isOk ? 0 : 1;
        echo ($isOk ? 'ok   ' : 'FAIL ') . $name . "\n" . ($isOk ? '' : '     should be ' . json_encode($expected) . ', is ' . json_encode($actual) . "\n");
    }
    function attempt(callable $work): mixed {
        try { return $work(); } catch (OCP\AppFramework\Db\DoesNotExistException) { return 'unknown'; } catch (OCP\Files\NotPermittedException) { return 'refused'; }
    }
}
