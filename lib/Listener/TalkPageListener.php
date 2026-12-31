<?php
declare(strict_types=1);
namespace OCA\Scribe\Listener;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\RecorderPage;
use OCA\Scribe\Service\Failure;
use OCA\Text\Event\LoadEditor;
use OCP\App\IAppManager;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\Events\BeforeTemplateRenderedEvent;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\IUserSession;
use OCP\Util;
use Psr\Log\LoggerInterface;

/**
 * Adds Scribe to the page of Talk.
 *
 * @implements IEventListener<BeforeTemplateRenderedEvent>
 */
class TalkPageListener implements IEventListener {
    private const TALK = 'spreed';
    /** Older versions are untested; the frontend reaches into the inside of Talk */
    private const MIN_TALK_VERSION = '25.0.0';

    public function __construct(
        private IAppManager $apps,
        private IUserSession $session,
        private RecorderPage $page,
        private LoggerInterface $logger,
    ) {}

    public function handle(Event $event): void {
        if (!$event instanceof BeforeTemplateRenderedEvent || $event->getResponse()->getApp() !== self::TALK) {
            return;
        }
        try {
            $this->addTo($event);
        } catch (\Throwable $e) {
            // A problem here must never keep anybody from talking
            $this->logger->error('[Scribe] Could not add Scribe to Talk: ' . Failure::describe($e));
        }
    }

    private function addTo(BeforeTemplateRenderedEvent $event): void {
        $userId = $this->session->getUser()?->getUID();
        $response = $event->getResponse();
        if ($userId === null
            || $response->getTemplateName() !== 'index'
            || !class_exists(LoadEditor::class)
            || version_compare($this->apps->getAppVersion(self::TALK), self::MIN_TALK_VERSION, '<')) {
            return;
        }
        // Before all apps: whoever listens to keys first can keep them from the others, see src/talk/firstKeys.js
        Util::addInitScript(Application::APP_ID, 'scribe-talk-first');
        Util::addScript(Application::APP_ID, 'scribe-talk', self::TALK);
        $this->page->prepare($userId);

        $csp = $response->getContentSecurityPolicy();
        if ($csp instanceof ContentSecurityPolicy) {
            $this->page->allowSpeechServer($csp);
        }
    }
}
