<?php
declare(strict_types=1);
namespace OCA\Scribe\Listener;

use OCA\Scribe\Service\CallDocumentsService;
use OCA\Scribe\Service\CallNotesService;
use OCA\Scribe\Service\Failure;
use OCA\Scribe\Service\JournalKeys;
use OCA\Scribe\Service\ReworkService;
use OCA\Scribe\Service\SoundsService;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\User\Events\UserDeletedEvent;
use Psr\Log\LoggerInterface;

/** @implements IEventListener<UserDeletedEvent> */
class UserDeletedListener implements IEventListener {
    public function __construct(
        private ReworkService $rework,
        private CallNotesService $callNotes,
        private CallDocumentsService $documents,
        private SoundsService $sounds,
        private JournalKeys $journalKeys,
        private LoggerInterface $logger,
    ) {}

    public function handle(Event $event): void {
        if (!$event instanceof UserDeletedEvent) {
            return;
        }
        foreach ([$this->rework, $this->callNotes, $this->documents, $this->sounds, $this->journalKeys] as $service) {
            try {
                $service->deleteAllOf($event->getUser()->getUID());
            } catch (\Throwable $e) {
                // The others still have to go
                $this->logger->error('[Scribe] Could not delete everything of a deleted user. ' . Failure::describe($e));
            }
        }
    }
}
