<?php
declare(strict_types=1);
namespace OCA\Scribe\Listener;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\ConfigService;
use OCA\Scribe\Service\Failure;
use OCP\AppFramework\Http\Events\BeforeTemplateRenderedEvent;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\Util;
use Psr\Log\LoggerInterface;

/**
 * If nobody shall open Scribe without a connection, every page of the platform takes our worker away: src/offlineWorkerGone.js.
 * Otherwise one that hangs would stay as long as somebody tries to open Scribe. Nothing at all is loaded while it is switched on.
 *
 * @implements IEventListener<BeforeTemplateRenderedEvent>
 */
class NoWorkerListener implements IEventListener {
    public function __construct(
        private ConfigService $config,
        private LoggerInterface $logger,
    ) {}

    public function handle(Event $event): void {
        if (!$event instanceof BeforeTemplateRenderedEvent) {
            return;
        }
        try {
            if (!$this->config->getStartsOffline()) {
                Util::addScript(Application::APP_ID, 'scribe-offline-gone');
            }
        } catch (\Throwable $e) {
            // A problem here must never keep anybody from any page
            $this->logger->error('[Scribe] Could not take the worker away: ' . Failure::describe($e));
        }
    }
}
