<?php
declare(strict_types=1);
namespace OCA\Scribe\Listener;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\ConfigService;
use OCA\Scribe\Service\Failure;
use OCP\AppFramework\Http\Events\BeforeLoginTemplateRenderedEvent;
use OCP\AppFramework\Http\Events\BeforeTemplateRenderedEvent;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\Util;
use Psr\Log\LoggerInterface;

/**
 * Whoever signs out takes the keys of this browser with them, wherever that leads: src/offlineKey.js. On every page for users, and
 * where somebody signs in. Not on public pages: they look as if nobody was signed in.
 *
 * @implements IEventListener<BeforeTemplateRenderedEvent|BeforeLoginTemplateRenderedEvent>
 */
class KeyListener implements IEventListener {
    public function __construct(
        private ConfigService $config,
        private LoggerInterface $logger,
    ) {}

    public function handle(Event $event): void {
        try {
            $isForUsers = $event instanceof BeforeTemplateRenderedEvent && $event->isLoggedIn() && $event->getResponse()->getRenderAs() === 'user';
            // Without copies of recordings there are no keys, see startsOffline() in offlineStart.js
            if (($isForUsers || $event instanceof BeforeLoginTemplateRenderedEvent) && $this->config->getKeepsUnsent()) {
                Util::addScript(Application::APP_ID, 'scribe-offline-key');
            }
        } catch (\Throwable $e) {
            // A problem here must never keep anybody from any page
            $this->logger->error('[Scribe] Could not look after the keys in the browser: ' . Failure::describe($e));
        }
    }
}
