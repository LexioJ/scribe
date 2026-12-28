<?php
declare(strict_types=1);
namespace OCA\Scribe\Migration;

use OCA\Scribe\Service\Failure;
use OCA\Scribe\Service\ReworkService;
use OCP\Migration\IOutput;
use OCP\Migration\IRepairStep;
use Psr\Container\ContainerInterface;
use Psr\Log\LoggerInterface;

/** Before Scribe is disabled or removed: no sound may stay behind. Settings, templates and tables do, because it may come back. */
class EndRecordings implements IRepairStep {
    public function __construct(
        private ContainerInterface $container,
        private LoggerInterface $logger,
    ) {}

    public function getName(): string {
        return 'End recordings that wait for a more accurate text';
    }

    /** Whatever happens, it must be possible to switch the app off */
    public function run(IOutput $output): void {
        try {
            $this->container->get(ReworkService::class)->abandonAll();
        } catch (\Throwable $e) {
            $this->logger->error('[Scribe] Could not end the recordings. ' . Failure::describe($e));
        }
    }
}
