<?php
declare(strict_types=1);
namespace OCA\Scribe\Migration;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\Failure;
use OCA\Scribe\Service\ReworkService;
use OCP\Migration\IOutput;
use OCP\Migration\IRepairStep;
use OCP\TaskProcessing\IManager;
use Psr\Container\ContainerInterface;
use Psr\Log\LoggerInterface;

/** Before Scribe is disabled or removed: no sound and no question to the AI may stay behind. Settings, templates and tables do, because it may come back. */
class EndRecordings implements IRepairStep {
    public function __construct(
        private ContainerInterface $container,
        private LoggerInterface $logger,
    ) {}

    public function getName(): string {
        return 'End recordings that wait for a more accurate text, and questions to the AI';
    }

    /** Whatever happens, it must be possible to switch the app off */
    public function run(IOutput $output): void {
        $this->attempt('end the recordings', fn () => $this->container->get(ReworkService::class)->abandonAll());
        $this->attempt('delete AI tasks', function (): void {
            $tasks = $this->container->get(IManager::class);
            // Without a user: those of everybody. Each contains a whole text, and Nextcloud would keep it for months.
            foreach ($tasks->getTasks('', appId: Application::APP_ID) as $task) {
                $this->attempt('delete an AI task', fn () => $tasks->deleteTask($task));
            }
        });
    }

    private function attempt(string $what, callable $do): void {
        try {
            $do();
        } catch (\Throwable $e) {
            $this->logger->error("[Scribe] Could not $what. " . Failure::describe($e));
        }
    }
}
