<?php
declare(strict_types=1);
namespace OCA\Scribe\BackgroundJob;

use OCA\Scribe\Service\CallNotesService;
use OCA\Scribe\Service\ReworkService;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\BackgroundJob\TimedJob;

/** Deletes what is only kept for a short time: sound, and what people share about a call */
class CleanUpRecordings extends TimedJob {
    public function __construct(
        ITimeFactory $time,
        private ReworkService $rework,
        private CallNotesService $callNotes,
    ) {
        parent::__construct($time);
        $this->setInterval(300);
    }

    protected function run($argument): void {
        // First what cannot fail: the other one depends on the Text app
        $this->callNotes->cleanUp();
        $this->rework->cleanUp();
    }
}
