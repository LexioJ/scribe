<?php

// No strict_types here, on purpose: Text 9.0.3 changed the ID of a file from a number to a string.
// Without it PHP turns one into the other, so this works with every version of Text.

namespace OCA\Scribe\Service;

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
            $sessions = $this->container->get(SessionService::class)->getActiveSessions($fileId);
            return array_filter($sessions, fn (array $session): bool => $exceptUser === null || $session['userId'] !== $exceptUser) !== [];
        } catch (\Throwable $e) {
            $this->logger->warning('[Scribe] Text does not tell whether a document is open', ['exception' => $e]);
            return true;
        }
    }
}
