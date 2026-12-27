<?php
declare(strict_types=1);
namespace OCA\Scribe\Listener;

use OCA\Scribe\Service\CallDocumentsService;
use OCA\Scribe\Service\CallNotesService;
use OCA\Scribe\Service\ReworkService;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\User\Events\UserDeletedEvent;

/** @implements IEventListener<UserDeletedEvent> */
class UserDeletedListener implements IEventListener {
    public function __construct(
        private ReworkService $rework,
        private CallNotesService $callNotes,
        private CallDocumentsService $documents,
    ) {}

    public function handle(Event $event): void {
        if ($event instanceof UserDeletedEvent) {
            $this->rework->deleteAllOf($event->getUser()->getUID());
            $this->callNotes->deleteAllOf($event->getUser()->getUID());
            $this->documents->deleteAllOf($event->getUser()->getUID());
        }
    }
}
