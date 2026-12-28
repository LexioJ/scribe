<?php

// No strict_types here, on purpose: the ID of a document was a number up to Text 9.0.2 and is a string since 9.0.3.

namespace OCA\Scribe\Service;

use OCA\Text\Service\DocumentService;
use OCA\Text\Service\SessionService;
use Psr\Container\ContainerInterface;
use Psr\Log\LoggerInterface;

/** Who has a document open in the Text app. The only place that asks for it, because Text does not promise this interface. */
class TextSessions {
    public function __construct(
        private ContainerInterface $container,
        private LoggerInterface $logger,
    ) {}

    /**
     * @param string|null $exceptUser Ignore sessions of this user
     * @return bool true as well if Text does not answer as expected: then nobody may write into the file or unlock it
     */
    public function isOpen(int $fileId, ?string $exceptUser = null): bool {
        if (!class_exists(SessionService::class)) {
            return false;
        }
        try {
            $service = $this->container->get(SessionService::class);
            $documentId = $this->documentId($service, $fileId);
            $sessions = $documentId === null ? [] : $service->getActiveSessions($documentId);
            return array_filter($sessions, fn (array $session): bool => $exceptUser === null || $session['userId'] !== $exceptUser) !== [];
        } catch (\Throwable $e) {
            $this->logger->warning('[Scribe] Text does not tell whether a document is open: ' . Failure::describe($e));
            return true;
        }
    }

    /**
     * Up to 9.0.2, a document had the ID of its file, a number. Since 9.0.3 it has one of its own.
     *
     * @return int|string|null null if nobody has ever opened the file
     */
    private function documentId(SessionService $service, int $fileId): int|string|null {
        if (method_exists(DocumentService::class, 'getDocumentForFile')) {
            return $this->container->get(DocumentService::class)->getDocumentForFile($fileId)?->getId();
        }
        $type = (new \ReflectionMethod($service, 'getActiveSessions'))->getParameters()[0]->getType();
        if ((string)$type !== 'int') {
            // Asking with the wrong ID would mean that nobody has it open
            throw new \RuntimeException('Unknown ID of documents');
        }
        return $fileId;
    }
}
