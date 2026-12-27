<?php
declare(strict_types=1);
namespace OCA\Scribe\Settings;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\ConfigService;
use OCA\Scribe\Service\ModelService;
use OCA\Scribe\Service\SpeechService;
use OCP\App\IAppManager;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\AppFramework\Services\IInitialState;
use OCP\Defaults;
use OCP\Settings\ISettings;
use OCP\Util;

class AdminSettings implements ISettings {
    public function __construct(
        private ConfigService $configService,
        private ModelService $modelService,
        private SpeechService $speech,
        private IAppManager $appManager,
        private IInitialState $initialState,
        private Defaults $defaults,
    ) {}

    public function getForm(): TemplateResponse {
        // Load admin settings script using modern module loading
        Util::addScript(Application::APP_ID, 'scribe-adminSettings');
        Util::addStyle(Application::APP_ID, 'scribe-adminSettings');

        $this->initialState->provideInitialState('config', [
            'provider' => $this->configService->getProvider(),
            'serverUrl' => $this->configService->getWsUrl(),
            'requireConsent' => $this->configService->getRequireConsent(),
            'showOverview' => $this->configService->getShowOverview(),
            'words' => $this->configService->getWords(),
            'modelStatus' => $this->modelService->getModelStatus(ModelService::WHISPER)['status'],
            'speech' => $this->speech->getSettings(),
            'hasNextcloudSpeech' => $this->speech->hasNextcloudProvider(),
            'platformName' => $this->configService->getPlatformName(),
            'themingName' => $this->defaults->getName(),
            'hasTextApp' => $this->appManager->isEnabledForAnyone('text'),
        ]);

        return new TemplateResponse(Application::APP_ID, 'admin', [], 'blank');
    }

    public function getSection(): string {
        return 'scribe';
    }

    public function getPriority(): int {
        return 50;
    }
}
