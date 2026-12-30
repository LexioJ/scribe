<?php
// Run with: php tests/php/waitingRecordings.php    Recordings whose job is gone, because it has broken off in the middle
declare(strict_types=1);
namespace OCP\BackgroundJob { interface IJobList {} class QueuedJob {} }
namespace OCA\Scribe\Db {
    class RecordingMapper {
        public array $rows = [];
        public function findByStatus(string $status): array { return array_values(array_filter($this->rows, fn ($recording) => $recording->getStatus() === $status)); }
        public array $old = [];
        public function findCreatedBefore(int $time): array { return $this->old; }
        public function delete(Recording $recording): void {}
        public function update(Recording $recording): void {}
    }
}
namespace OCA\Scribe\Service { class RecordingStorage {} }
namespace {
    use OCA\Scribe\Db\{Recording, RecordingMapper};
    use OCA\Scribe\Service\ReworkService;

    require __DIR__ . '/stubs/nextcloud.php';
    foreach (['Db/Recording', 'BackgroundJob/ReworkRecording', 'Service/ReworkService'] as $file) require REPO . "/lib/$file.php";

    $now = 100_000;
    $jobs = new class implements OCP\BackgroundJob\IJobList {
        public array $ids = [2];
        public function has(string $class, array $argument): bool { return in_array($argument['id'], $this->ids, true); }
        public function add(string $class, array $argument): void { $this->ids[] = $argument['id']; }
    };
    $mapper = new RecordingMapper();
    foreach ([1 => ['waiting', 301], 2 => ['waiting', 5000], 3 => ['waiting', 10], 4 => ['running', 301], 5 => ['recording', 5000], 6 => ['failed', 5000]] as $id => [$status, $age]) {
        $recording = new Recording();
        $recording->setId($id);
        $recording->setStatus($status);
        $recording->setUpdated($now - $age);
        $mapper->rows[] = $recording;
    }
    $rework = (new ReflectionClass(ReworkService::class))->newInstanceWithoutConstructor();
    foreach (['mapper' => $mapper, 'jobList' => $jobs, 'time' => new class($now) implements OCP\AppFramework\Utility\ITimeFactory { public function __construct(private int $now) {} public function getTime(): int { return $this->now; } }] as $name => $value) (new ReflectionProperty(ReworkService::class, $name))->setValue($rework, $value);
    $rework->cleanUp();
    check('only the one that waits without a job gets a new one; the one that has just been stored gets its own in a moment', [2, 1], $jobs->ids);
    $rework->cleanUp();
    check('… and only once', [2, 1], $jobs->ids);

    $storage = new class extends OCA\Scribe\Service\RecordingStorage { public array $deleted = []; public function delete(int $id): void { if ($id === 1) throw new RuntimeException('locked'); $this->deleted[] = $id; } };
    $log = new class implements Psr\Log\LoggerInterface { public array $lines = []; public function error($m, array $c = []) { $this->lines[] = $m; } public function warning($m, array $c = []) {} public function debug($m, array $c = []) {} };
    $files = new class implements OCP\Files\IRootFolder { public function getUserFolder(string $user) { return new class { public function getFirstNodeById(int $id) { return null; } }; } };
    foreach (['storage' => $storage, 'logger' => $log, 'rootFolder' => $files] as $name => $value) (new ReflectionProperty(ReworkService::class, $name))->setValue($rework, $value);
    $make = function (int $id, string $status, int $age) use ($now): Recording { $recording = new Recording(); $recording->setId($id); $recording->setUserId('emma'); $recording->setStatus($status); $recording->setUpdated($now - $age); return $recording; };
    $mapper->rows = [];
    $mapper->old = [$make(1, 'failed', 0), $make(2, 'failed', 0), $make(3, 'failed', 0)];
    $rework->cleanUp();
    check('one that cannot be deleted does not keep the sound of the others', [[2, 3], 1], [$storage->deleted, count($log->lines)]);
    $mapper->old = [];
    $mapper->rows = [$make(4, 'applying', 11_000), $make(5, 'applying', 60)];
    $storage->deleted = [];
    $rework->cleanUp();
    check('broken off while it was put into the transcript: ended after three hours, like any other', [[4], 'failed', 'applying'], [$storage->deleted, $mapper->rows[0]->getStatus(), $mapper->rows[1]->getStatus()]);
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
