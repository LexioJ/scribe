<?php

declare(strict_types=1);

// Closing a transcript: a lock that was left behind goes, and without one there is nothing to complain about
namespace Psr\Log { interface LoggerInterface { public function warning($message, array $context = []); } }
namespace OCP { interface IRequest {} }
namespace OCP\AppFramework { class Controller { public function __construct(string $app, $request) {} } }
namespace OCP\AppFramework\Http { class JSONResponse { public function __construct(public $data = [], public int $status = 200) {} } }
namespace OCP\AppFramework\Http\Attribute { #[\Attribute] class NoAdminRequired {} }
namespace OCP\Files { interface File {} interface IRootFolder {} }
namespace OCP\Files\Lock {
    interface ILock { const TYPE_USER = 0; const TYPE_APP = 1; }
    interface ILockManager {}
    class LockContext { public function __construct(public $node, public int $type, public string $owner) {} }
}
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Service { class TextSessions { public function __construct(private bool $isOpen) {} public function isOpen(int $id, ?string $userId = null): bool { return $this->isOpen; } } }

namespace {
    require __DIR__ . '/../../lib/Service/Failure.php';
    require __DIR__ . '/../../lib/Service/TextLock.php';
    require __DIR__ . '/../../lib/Controller/TranscriptController.php';

    class Lock implements OCP\Files\Lock\ILock { public function __construct(private int $type, private string $owner) {} public function getType(): int { return $this->type; } public function getOwner(): string { return $this->owner; } }

    $release = function (bool $isLocked, bool $isOpen, bool $fails = false, ?Lock $lock = null): array {
        $file = new class implements OCP\Files\File { public function getId(): int { return 7; } public function isUpdateable(): bool { return true; } };
        $root = new class($file) implements OCP\Files\IRootFolder { public function __construct(private $file) {} public function getUserFolder(string $user) { return $this; } public function getFirstNodeById(int $id) { return $this->file; } };
        $locks = new class($isLocked, $fails, $lock ?? new Lock(1, 'text')) implements OCP\Files\Lock\ILockManager {
            public int $unlocked = 0;
            public function __construct(private bool $isLocked, private bool $fails, private Lock $lock) {}
            public function isLockProviderAvailable(): bool { return true; }
            public function getLocks(int $id): array { return $this->isLocked ? [$this->lock] : []; }
            public function unlock($context): void { if (!$this->isLocked || $this->fails) throw new RuntimeException('No lock found'); $this->unlocked++; }
        };
        $log = new class implements Psr\Log\LoggerInterface { public int $warnings = 0; public function warning($message, array $context = []) { $this->warnings++; } };
        $arguments = ['request' => new class implements OCP\IRequest {}, 'rootFolder' => $root, 'lock' => new OCA\Scribe\Service\TextLock($locks, new OCA\Scribe\Service\TextSessions($isOpen), $log), 'userId' => 'anna'];
        $status = (new OCA\Scribe\Controller\TranscriptController(...$arguments))->release(7)->status;
        return [$status, $locks->unlocked, $log->warnings];
    };
    $failed = 0;
    foreach ([
        'a lock that was left behind goes' => [$release(true, false), [200, 1, 0]],
        'closed properly: nothing to do, and no warning' => [$release(false, false), [200, 0, 0]],
        'somebody else has it open: the lock stays' => [$release(true, true), [200, 0, 0]],
        'somebody has locked it in Files: that is none of our business' => [$release(true, false, lock: new Lock(0, 'ben')), [200, 0, 0]],
        'another app has locked it' => [$release(true, false, lock: new Lock(1, 'richdocuments')), [200, 0, 0]],
        'a lock that cannot be taken away is worth a warning' => [$release(true, false, true), [200, 0, 1]],
    ] as $what => [$found, $expected]) {
        $failed += $found === $expected ? 0 : 1;
        echo $found === $expected ? 'ok   ' : 'FAIL ', $what, $found === $expected ? '' : ' ' . json_encode($found), "\n";
    }
    echo $failed ? "$failed failed\n" : "all good\n";
    exit($failed ? 1 : 0);
}
