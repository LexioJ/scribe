<?php
declare(strict_types=1);
namespace OCA\Scribe\Settings;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\ConfigService;
use OCA\Scribe\Service\SpeechService;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\AppFramework\Services\IInitialState;
use OCP\Defaults;
use OCP\Settings\ISettings;
use OCP\Util;

class PersonalSettings implements ISettings {
    public function __construct(
        private ConfigService $configService,
        private SpeechService $speech,
        private IInitialState $initialState,
        private Defaults $defaults,
        private ?string $userId,
    ) {}

    public function getForm(): TemplateResponse {
        // Load personal settings script using modern module loading
        Util::addScript(Application::APP_ID, 'scribe-personalSettings');
        Util::addStyle(Application::APP_ID, 'scribe-personalSettings');

        // Provide initial state to the frontend
        $this->initialState->provideInitialState('config', [
            'language' => $this->configService->getUserLanguage($this->userId),
            'defaultFolder' => $this->configService->getDefaultFolder($this->userId),
            'transcriptionMode' => $this->configService->getUserTranscriptionMode($this->userId),
            'words' => $this->configService->getUserWords($this->userId),
            'sharedWords' => array_column($this->configService->getWords(), 'word'),
            'provider' => $this->configService->getProvider(),
            'platformName' => $this->configService->getPlatformName() ?: $this->defaults->getName(),
            'hasServer' => $this->configService->getWsUrl() !== '',
            'improvesTranscripts' => $this->speech->isReady(),
            'sendsWords' => $this->speech->takesWords(),
        ]);

        return new TemplateResponse(Application::APP_ID, 'personal', [], 'blank');
    }

    public function getSection(): string {
        return 'scribe';
    }

    public function getPriority(): int {
        return 50;
    }
}
