<?php
// Run with: php tests/php/endRecordings.php    What happens to sound that waits if the app is disabled or removed
declare(strict_types=1);
namespace OCP { interface IConfig {} }
namespace OCP\BackgroundJob { interface IJobList {} class QueuedJob {} }
namespace OCP\Migration { interface IOutput {} interface IRepairStep {} }
namespace OCP\Notification { interface IManager {} }
namespace OCP\TaskProcessing { interface IManager {} class Task { public int $id = 0; } }
namespace Psr\Container { interface ContainerInterface { public function get(string $id); } }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Db {
    /** The table: every request reads a copy of its own */
    class RecordingMapper {
        public array $rows = []; public array $refuses = []; public bool $isAway = false;
        public function findByStatus(string $status): array { if ($this->isAway) throw new \RuntimeException('SPOKEN'); return array_values(array_map(fn ($row) => clone $row, array_filter($this->rows, fn ($row) => $row->getStatus() === $status))); }
        public function find(int $id): Recording { return isset($this->rows[$id]) ? clone $this->rows[$id] : throw new \OCP\AppFramework\Db\DoesNotExistException('gone'); }
        public function update(Recording $recording): void { if (in_array($recording->getId(), $this->refuses, true)) throw new \RuntimeException('refused'); $this->rows[$recording->getId()] = clone $recording; }
        public function claim(Recording $recording, string $from, string $to): bool { if ($this->rows[$recording->getId()]->getStatus() !== $from) return false; $recording->setStatus($to); $this->update($recording); return true; }
    }
}
namespace OCA\Scribe\Service {
    class RecordingStorage {
        public array $sound = []; public $meanwhile = null; public array $stuck = [];
        private function store(int $id): void { if ($this->meanwhile) ($this->meanwhile)(); $this->sound[$id] = true; }
        public function addChunk(int $id): void { $this->store($id); } public function copy(int $id): void { $this->store($id); } public function join(int $id): bool { $this->store($id); return true; }
        public function audio(int $id): never { if ($this->meanwhile) ($this->meanwhile)(); throw new \RuntimeException('no sound'); }
        public function delete(int $id): void { if (in_array($id, $this->stuck, true)) throw new \RuntimeException('Permission denied'); unset($this->sound[$id]); }
    }
    class ConfigService { public function getUserTranscriptionMode(string $user): string { return 'auto'; } public function refresh(string $user): void {} public function getAllWords(): array { return []; } }
    class SpeechService { public function transcribe(): array { return []; } }
}
namespace {
    use OCA\Scribe\Db\{Recording, RecordingMapper};
    use OCA\Scribe\Migration\EndRecordings;
    use OCA\Scribe\Service\{ConfigService, RecordingStorage, ReworkService, SpeechService};

    require __DIR__ . '/stubs/nextcloud.php';
    foreach (['Db/Recording', 'BackgroundJob/ReworkRecording', 'Service/ReworkService', 'Migration/EndRecordings'] as $file) require REPO . "/lib/$file.php";

    class World1 {
        public RecordingMapper $mapper; public RecordingStorage $storage; public ReworkService $rework; public EndRecordings $step; public array $told = []; public array $log = []; public array $tasks = [11 => 'emma', 12 => 'liam', 13 => 'emma']; public int $jobs = 0;
        public function __construct() {
            $this->mapper = new RecordingMapper(); $this->storage = new RecordingStorage(); $world = $this;
            $services = ['mapper' => $this->mapper, 'storage' => $this->storage, 'settings' => new ConfigService(), 'speech' => new SpeechService(),
                'logger' => $logger = new class($world) implements Psr\Log\LoggerInterface { public function __construct(private $world) {} public function error($m, array $c = []) { $this->world->log[] = $m; } public function warning($m, array $c = []) {} public function debug($m, array $c = []) {} },
                'time' => new class implements OCP\AppFramework\Utility\ITimeFactory { public function getTime(): int { return 100; } public function getDateTime() { return null; } },
                'jobList' => new class($world) implements OCP\BackgroundJob\IJobList { public function __construct(private $world) {} public function add(): void { $this->world->jobs++; } public function scheduleAfter(): void { $this->world->jobs++; } },
                'rootFolder' => new class implements OCP\Files\IRootFolder { public function getUserFolder(string $user) { return new class { public function getFirstNodeById(int $id) { return $id ? new class($id) implements OCP\Files\File { public function __construct(private int $id) {} public function getId(): int { return $this->id; } public function getName(): string { return 'a.md'; } public function getContent(): string { return ''; } } : null; } }; } },
                'notifications' => new class($world) implements OCP\Notification\IManager { public function __construct(private $world) {} public function createNotification(): object { return new class { public array $set = []; public function __call(string $name, array $args) { $this->set[$name] = $args; return $this; } }; } public function notify(object $n): void { $this->world->told[] = $n->set['setObject'][1] . ' ' . $n->set['setSubject'][0]; } }];
            $this->rework = (new ReflectionClass(ReworkService::class))->newInstanceWithoutConstructor();
            foreach ($services as $name => $value) (new ReflectionProperty(ReworkService::class, $name))->setValue($this->rework, $value);
            $this->step = new EndRecordings(new class($this->rework, $world) implements Psr\Container\ContainerInterface { public function __construct(private $rework, private $world) {} public function get(string $id) {
                if ($id === ReworkService::class) return $this->rework;
                return new class($this->world) { public function __construct(private $world) {}
                    public function getTasks(?string $user, ?string $taskTypeId = null, ?string $appId = null): array { return $user === '' && $appId === 'scribe' ? array_map(function (int $id) { $task = new OCP\TaskProcessing\Task(); $task->id = $id; return $task; }, array_keys($this->world->tasks)) : []; }
                    public function deleteTask(object $task): void { if ($task->id === 12) throw new RuntimeException('refused'); unset($this->world->tasks[$task->id]); } };
            } }, $logger);
        }
        public function add(int $id, string $status, bool $isImport = false): Recording {
            $recording = new Recording();
            $recording->setId($id); $recording->setUserId('emma'); $recording->setStatus($status); $recording->setAttempts(0); $recording->setUpdated(1);
            if ($status !== 'recording') { $recording->setFileId($id * 10); $recording->setDetails(json_encode(['isImport' => $isImport, 'language' => 'de', 'turns' => [], 'live' => $isImport || $id === 7 ? [] : [['start' => 1, 'end' => 2, 'text' => 'Guten Morgen']]])); }
            $this->mapper->rows[$id] = clone $recording;
            if ($status !== 'failed') $this->storage->sound[$id] = true;
            return $recording;
        }
        public function disable(): void { $this->step->run(new class implements OCP\Migration\IOutput {}); }
        public function states(): string { return implode(' ', array_map(fn ($row) => $row->getStatus(), $this->mapper->rows)); }
    }

    $world = new World1();
    $world->add(1, 'recording'); $world->add(2, 'waiting'); $world->add(3, 'running'); $world->add(4, 'ready'); $world->add(5, 'waiting', true); $world->add(6, 'failed'); $world->add(7, 'applying');
    $world->disable();
    check('no sound and no text stays, and each one has failed', [[], 'failed failed failed failed failed failed failed'], [$world->storage->sound, $world->states()]);
    check('questions to the AI go as well, those of everybody, also if one cannot be deleted', [[12], ['[Scribe] Could not delete an AI task. RuntimeException: refused']], [array_keys($world->tasks), preg_replace('/ \(.*/', '', $world->log)]);
    $world->tasks = [];
    $told = ['20 improvement_failed', '50 transcription_failed', '30 improvement_failed', '40 improvement_failed', '70 transcription_failed'];
    check('whoever waits for a text gets to know it, but not again about the old one', $told, $world->told);
    $world->disable();
    check('disabled once more: nobody is told twice', $told, $world->told);

    $world = new World1();
    $world->tasks = [];
    foreach (range(1, 4) as $id) $world->add($id, 'waiting');
    $world->mapper->refuses = [1]; $world->storage->stuck = [2];
    $world->disable();
    check('one that cannot be changed and one that cannot be deleted do not stop the others', [[2], 2], [array_keys($world->storage->sound), count($world->log)]);
    $world->mapper->isAway = true;
    $world->disable();
    check('without the table the app can be disabled all the same', 3, count($world->log));

    /** @param callable $work what is under way while the app is being disabled */
    $during = function (string $status, callable $work): array {
        $world = new World1();
        $recording = $world->add(1, $status);
        $world->storage->meanwhile = function () use ($world) { $world->storage->meanwhile = null; $world->disable(); };
        $answer = $work($world->rework, $recording);
        return [$answer, array_keys($world->storage->sound), $world->states(), $world->jobs];
    };
    $file = new class implements OCP\Files\File { public function getId(): int { return 10; } public function getContent(): string { return ''; } };
    check('sound that arrives in this moment', [false, [], 'failed', 0], $during('recording', fn ($rework, $recording) => $rework->addSound($recording, 3, 'sound', 1000)));
    check('a file that is being copied', [null, [], 'failed', 0], $during('recording', fn ($rework, $recording) => $rework->copySound($recording, $file)));
    check('a recording that has just ended', [false, [], 'failed', 0], $during('recording', fn ($rework, $recording) => $rework->start($recording, $file, 3, [])));
    // A proxy gives up after a minute, and the browser sends the same again while the first request is still under way
    $twice = function (callable $work): array {
        $world = new World1();
        $recording = $world->add(1, 'recording');
        $world->storage->meanwhile = function () use ($world) { $world->storage->meanwhile = null; $world->mapper->rows[1]->setStatus('waiting'); };
        return [$work($world->rework, $recording), array_keys($world->storage->sound), $world->states()];
    };
    check('the end of a recording comes twice: its sound stays', [true, [1], 'waiting'], $twice(fn ($rework, $recording) => $rework->start($recording, $file, 3, [])));
    check('a piece of it arrives once more, after the end', [false, [1], 'waiting'], $twice(fn ($rework, $recording) => $rework->addSound($recording, 3, 'sound', 1000)));
    check('one the speech server is working on does not come back', [null, [], 'failed', 0], $during('waiting', fn ($rework, $recording) => $rework->run($recording)));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
