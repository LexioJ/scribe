<?php
declare(strict_types=1);
namespace OCA\Scribe\BackgroundJob;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\Failure;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\BackgroundJob\TimedJob;
use OCP\TaskProcessing\IManager;
use OCP\TaskProcessing\Task;
use Psr\Log\LoggerInterface;

/**
 * The browser deletes an AI task as soon as it has the answer. If it crashes before that, or somebody quits it
 * while the AI is still reading, Nextcloud would keep the task for half a year, and with it what was said.
 */
class CleanUpAiTasks extends TimedJob {
    private const HOUR = 3600;
    private const DAY = 24 * self::HOUR;
    /** A browser that is still there fetches the answer within seconds */
    private const FINISHED = [Task::STATUS_SUCCESSFUL, Task::STATUS_FAILED, Task::STATUS_CANCELLED];

    public function __construct(
        ITimeFactory $time,
        private IManager $tasks,
        private LoggerInterface $logger,
    ) {
        parent::__construct($time);
        $this->setInterval(self::HOUR);
    }

    protected function run($argument): void {
        try {
            $this->deleteOld();
        } catch (\Throwable $e) {
            $this->logger->error('[Scribe] Could not delete old AI tasks. ' . Failure::describe($e));
        }
    }

    private function deleteOld(): void {
        // Without a user: the tasks of everybody
        foreach ($this->tasks->getTasks('', appId: Application::APP_ID) as $task) {
            $patience = in_array($task->getStatus(), self::FINISHED, true) ? self::HOUR : self::DAY;
            if ($task->getLastUpdated() < $this->time->getTime() - $patience) {
                $this->tasks->deleteTask($task);
            }
        }
    }
}
