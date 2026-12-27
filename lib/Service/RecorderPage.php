<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCA\Text\Event\LoadEditor;
use OCP\App\IAppManager;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Services\IInitialState;
use OCP\Defaults;
use OCP\EventDispatcher\IEventDispatcher;
use OCP\Share\IManager;

/** What a page needs on which Scribe records: Scribe's own page and the one of Talk */
class RecorderPage {
    /** Apps that open a Word document in the browser */
    private const OFFICE_APPS = ['richdocuments', 'onlyoffice', 'eurooffice', 'officeonline'];

    public function __construct(
        private IInitialState $initialState,
        private IEventDispatcher $eventDispatcher,
        private ConfigService $config,
        private SpeechService $speech,
        private Defaults $defaults,
        private IAppManager $apps,
        private IManager $shares,
    ) {}

    /** Load the editor and tell the browser the settings */
    public function prepare(string $userId): void {
        if (class_exists(LoadEditor::class)) {
            $this->eventDispatcher->dispatchTyped(new LoadEditor());
        }
        $this->initialState->provideInitialState('config', [
            'wsUrl' => $this->config->getWsUrl(),
            'language' => $this->config->getUserLanguage($userId),
            'defaultFolder' => $this->config->getDefaultFolder($userId),
            'provider' => $this->config->getProvider(),
            'transcriptionMode' => $this->config->getUserTranscriptionMode($userId),
            'platformName' => $this->config->getPlatformName() ?: $this->defaults->getName(),
            'improvesTranscripts' => $this->speech->isReady(),
            'requireConsent' => $this->config->getRequireConsent(),
            'words' => $this->config->getAllWords($userId),
            'showOverview' => $this->config->getShowOverview(),
            'hasTrash' => $this->apps->isEnabledForUser('files_trashbin'),
            'hasOffice' => array_filter(self::OFFICE_APPS, $this->apps->isEnabledForUser(...)) !== [],
            'canShare' => $this->shares->shareApiEnabled() && !$this->shares->sharingDisabledForUser($userId),
        ]);
    }

    /** Let the browser connect to the WhisperLiveKit server */
    public function allowSpeechServer(ContentSecurityPolicy $csp): void {
        $url = parse_url($this->config->getWsUrl());
        if (!isset($url['scheme'], $url['host'])) {
            return;
        }
        $port = isset($url['port']) ? ':' . $url['port'] : '';
        $csp->addAllowedConnectDomain(($url['scheme'] === 'ws' ? 'ws' : 'wss') . '://' . $url['host'] . $port);
    }
}
