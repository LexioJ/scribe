<?php
// Run with: php tests/php/cleanUpAiTasks.php    Which AI tasks does the job delete?
declare(strict_types=1);
namespace OCP\BackgroundJob {
    abstract class TimedJob {
        const TIME_INSENSITIVE = 0;
        public int $interval = 0;
        public int $sensitivity = 1;
        public function __construct(protected \OCP\AppFramework\Utility\ITimeFactory $time) {}
        public function setInterval(int $seconds): void { $this->interval = $seconds; }
        public function setTimeSensitivity(int $sensitivity): void { $this->sensitivity = $sensitivity; }
        abstract protected function run($argument): void;
        public function start(): void { $this->run(null); }
    }
}
namespace OCP\TaskProcessing {
    class Task {
        const STATUS_CANCELLED = 5;
        const STATUS_FAILED = 4;
        const STATUS_SUCCESSFUL = 3;
        const STATUS_RUNNING = 2;
        const STATUS_SCHEDULED = 1;
        const STATUS_UNKNOWN = 0;
        public function __construct(public int $id, public string $app, public string $user, public int $status, public int $changed) {}
        public function getStatus(): int { return $this->status; }
        public function getLastUpdated(): int { return $this->changed; }
    }
    interface IManager {}
}
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace {
    use OCP\TaskProcessing\Task;

    require __DIR__ . '/stubs/nextcloud.php';
    require REPO . '/lib/BackgroundJob/CleanUpAiTasks.php';

    const NOW = 1_800_000_000;
    const MINUTE = 60;
    const HOUR = 3600;
    $time = new class implements OCP\AppFramework\Utility\ITimeFactory { public function getTime(): int { return NOW; } };
    $manager = new class implements OCP\TaskProcessing\IManager {
        public array $tasks = [];
        /** As in Nextcloud: an empty user means everybody */
        public function getTasks(?string $userId, ?string $taskTypeId = null, ?string $appId = null): array {
            return array_values(array_filter($this->tasks, fn (Task $task) => ($userId === '' || $task->user === $userId) && ($appId === null || $task->app === $appId)));
        }
        public function deleteTask(Task $task): void { unset($this->tasks[$task->id]); }
    };
    foreach ([
        new Task(1, 'scribe', 'anna', Task::STATUS_SUCCESSFUL, NOW - 50 * MINUTE),
        new Task(2, 'scribe', 'ben', Task::STATUS_SUCCESSFUL, NOW - 70 * MINUTE),
        new Task(3, 'scribe', 'anna', Task::STATUS_FAILED, NOW - 70 * MINUTE),
        new Task(4, 'scribe', 'anna', Task::STATUS_CANCELLED, NOW - 70 * MINUTE),
        new Task(5, 'scribe', 'ben', Task::STATUS_SCHEDULED, NOW - 23 * HOUR),
        new Task(6, 'scribe', 'anna', Task::STATUS_RUNNING, NOW - 23 * HOUR),
        new Task(7, 'scribe', 'ben', Task::STATUS_SCHEDULED, NOW - 25 * HOUR),
        new Task(8, 'scribe', 'anna', Task::STATUS_RUNNING, NOW - 25 * HOUR),
        new Task(9, 'assistant', 'anna', Task::STATUS_SUCCESSFUL, NOW - 200 * HOUR),
    ] as $task) $manager->tasks[$task->id] = $task;

    $job = new OCA\Scribe\BackgroundJob\CleanUpAiTasks($time, $manager, new class implements Psr\Log\LoggerInterface { public function warning($m, array $c = []) {} public function debug($m, array $c = []) {} });
    $job->start();
    $left = array_keys($manager->tasks);
    check('an answer nobody has fetched for an hour goes, whoever has asked; a newer one stays', [1], array_values(array_intersect($left, [1, 2, 3, 4])));
    check('as long as there is no answer, somebody may still be waiting for it, but not for more than a day', [5, 6], array_values(array_intersect($left, [5, 6, 7, 8])));
    check('other apps keep theirs', true, in_array(9, $left));
    check('it looks every hour, not only at night', [HOUR, 1], [$job->interval, $job->sensitivity]);
    check('the job is known to Nextcloud', true, str_contains(file_get_contents(REPO . '/appinfo/info.xml'), '<job>OCA\Scribe\BackgroundJob\CleanUpAiTasks</job>'));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
