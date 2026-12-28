<?php
declare(strict_types=1);
namespace OCA\Scribe\BackgroundJob;

use OCA\Scribe\Service\CallNotesService;
use OCA\Scribe\Service\Failure;
use OCA\Scribe\Service\ReworkService;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\BackgroundJob\TimedJob;
use Psr\Log\LoggerInterface;

/** Deletes what is only kept for a short time: sound, and what people share about a call */
class CleanUpRecordings extends TimedJob {
    public function __construct(
        ITimeFactory $time,
        private ReworkService $rework,
        private CallNotesService $callNotes,
        private LoggerInterface $logger,
    ) {
        parent::__construct($time);
        $this->setInterval(300);
    }

    protected function run($argument): void {
        // If one of them fails, the other one still has to be done
        foreach ([$this->callNotes, $this->rework] as $service) {
            try {
                $service->cleanUp();
            } catch (\Throwable $e) {
                $this->logger->error('[Scribe] Could not clean up. ' . Failure::describe($e));
            }
        }
    }
}
