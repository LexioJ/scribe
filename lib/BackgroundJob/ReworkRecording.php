<?php
declare(strict_types=1);
namespace OCA\Scribe\BackgroundJob;

use OCA\Scribe\Db\RecordingMapper;
use OCA\Scribe\Service\Failure;
use OCA\Scribe\Service\ReworkService;
use OCP\AppFramework\Db\DoesNotExistException;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\BackgroundJob\QueuedJob;
use Psr\Log\LoggerInterface;

class ReworkRecording extends QueuedJob {
    public function __construct(
        ITimeFactory $time,
        private RecordingMapper $mapper,
        private ReworkService $rework,
        private LoggerInterface $logger,
    ) {
        parent::__construct($time);
    }

    protected function run($argument): void {
        try {
            $this->rework->run($this->mapper->find((int)$argument['id']));
        } catch (DoesNotExistException) {
            // Cancelled in the meantime
        } catch (\Throwable $e) {
            $this->logger->error('[Scribe] Could not work on a recording. ' . Failure::describe($e));
        }
    }
}
