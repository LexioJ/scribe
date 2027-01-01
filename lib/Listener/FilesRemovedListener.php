<?php
declare(strict_types=1);
namespace OCA\Scribe\Listener;

use OCA\Scribe\Service\CallDocumentsService;
use OCA\Scribe\Service\Failure;
use OCA\Scribe\Service\SoundsService;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\Files\Cache\CacheEntriesRemovedEvent;
use OCP\Files\Cache\ICacheEvent;
use Psr\Log\LoggerInterface;

/**
 * Forgets deleted transcripts, their sound, and minutes. Files in the trash still exist.
 *
 * @implements IEventListener<CacheEntriesRemovedEvent>
 */
class FilesRemovedListener implements IEventListener {
    public function __construct(
        private CallDocumentsService $documents,
        private SoundsService $sounds,
        private LoggerInterface $logger,
    ) {}

    public function handle(Event $event): void {
        if (!$event instanceof CacheEntriesRemovedEvent) {
            return;
        }
        $fileIds = array_map(fn (ICacheEvent $entry): int => $entry->getFileId(), $event->getCacheEntryRemovedEvents());
        foreach ([$this->documents, $this->sounds] as $service) {
            try {
                $service->forgetFiles($fileIds);
            } catch (\Throwable $e) {
                // A problem here must never keep anybody from deleting files
                $this->logger->warning('[Scribe] Could not forget deleted documents: ' . Failure::describe($e));
            }
        }
    }
}
