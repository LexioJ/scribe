<?php
declare(strict_types=1);
namespace OCA\Scribe\Listener;

use OCA\Scribe\Service\CallDocumentsService;
use OCA\Scribe\Service\Failure;
use OCA\Talk\Events\RoomDeletedEvent;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use Psr\Log\LoggerInterface;

/**
 * Forgets which documents belonged to a conversation. The documents stay with those who made them.
 *
 * @implements IEventListener<RoomDeletedEvent>
 */
class ConversationDeletedListener implements IEventListener {
    public function __construct(
        private CallDocumentsService $documents,
        private LoggerInterface $logger,
    ) {}

    public function handle(Event $event): void {
        try {
            $this->documents->forgetConversation($event->getRoom()->getToken());
        } catch (\Throwable $e) {
            // A problem here must never keep anybody from deleting a conversation
            $this->logger->warning('[Scribe] Could not forget the documents of a conversation: ' . Failure::describe($e));
        }
    }
}
