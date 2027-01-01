<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use InvalidArgumentException;
use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\ConfigService;
use OCA\Scribe\Service\ServerCheck;
use OCA\Scribe\Service\SpeechService;
use OCA\Scribe\Service\Failure;
use OCA\Scribe\Service\TextService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;
use OCP\IUserSession;

/**
 * Settings for the whole instance.
 *
 * No access attributes on purpose: Nextcloud then only lets admins in and
 * checks the CSRF token.
 */
class AdminController extends Controller {
    public function __construct(
        IRequest $request,
        private ConfigService $configService,
        private ServerCheck $serverCheck,
        private SpeechService $speech,
        private TextService $text,
        private IUserSession $userSession,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    /**
     * Change one or more settings; omitted ones stay as they are.
     *
     * @param string|null $serverUrl WhisperLiveKit address, empty to remove the server
     * @param string|null $platformName What users call this Nextcloud, empty for the name from the theming
     * @param bool|null $showOverview Whether users see how long each person spoke
     * @param bool|null $keepsUnsent Whether browsers keep a recording until it is stored
     * @param bool|null $startsOffline Whether Scribe can be opened without a connection
     * @param list<array{word: string, heard: list<string>}>|null $words Spellings for all users
     */
    public function update(?string $provider = null, ?string $serverUrl = null, ?bool $requireConsent = null, ?string $platformName = null, ?bool $showOverview = null, ?bool $keepsUnsent = null, ?bool $startsOffline = null, #[\SensitiveParameter] ?array $words = null): JSONResponse {
        try {
            if ($serverUrl !== null) {
                $this->configService->setWsUrl($serverUrl);
            }
            if ($provider !== null) {
                $this->configService->setProvider($provider);
            }
        } catch (InvalidArgumentException $e) {
            return new JSONResponse(['error' => $e->getMessage()], 400);
        }
        if ($requireConsent !== null) {
            $this->configService->setRequireConsent($requireConsent);
        }
        if ($platformName !== null) {
            $this->configService->setPlatformName($platformName);
        }
        if ($showOverview !== null) {
            $this->configService->setShowOverview($showOverview);
        }
        if ($keepsUnsent !== null) {
            $this->configService->setKeepsUnsent($keepsUnsent);
        }
        if ($startsOffline !== null) {
            $this->configService->setStartsOffline($startsOffline);
        }
        if ($words !== null) {
            $this->configService->setWords($words);
        }
        return new JSONResponse([
            'words' => $this->configService->getWords(),
            'provider' => $this->configService->getProvider(),
            'serverUrl' => $this->configService->getWsUrl(),
            'requireConsent' => $this->configService->getRequireConsent(),
            'platformName' => $this->configService->getPlatformName(),
            'showOverview' => $this->configService->getShowOverview(),
            'keepsUnsent' => $this->configService->getKeepsUnsent(),
            'startsOffline' => $this->configService->getStartsOffline(),
        ]);
    }

    /** Whether the saved transcription server answers */
    public function checkServer(): JSONResponse {
        return new JSONResponse(['reachable' => $this->serverCheck->isReachable($this->configService->getWsUrl())]);
    }

    /**
     * Service for the more accurate transcript; omitted values stay as they are.
     *
     * @param string|null $key Empty to remove it. It is never sent back.
     */
    public function updateSpeech(?string $source = null, ?string $url = null, ?string $model = null, #[\SensitiveParameter] ?string $key = null): JSONResponse {
        try {
            $this->speech->updateSettings($source, $url, $model, $key);
        } catch (InvalidArgumentException $e) {
            return new JSONResponse(['error' => $e->getMessage()], 400);
        }
        return new JSONResponse($this->speech->getSettings());
    }

    /** Whether the chosen service turns sound into text with times, and what is wrong if not */
    public function checkSpeech(): JSONResponse {
        return new JSONResponse($this->speech->check($this->userSession->getUser()->getUID()));
    }

    /** What Nextcloud offers at the moment: administrators may just have changed it */
    public function nextcloudState(): JSONResponse {
        return new JSONResponse(['speech' => $this->speech->nextcloudState(), 'text' => $this->text->nextcloudState()]);
    }

    /**
     * AI for minutes, suggestions and dictations; omitted values stay as they are.
     *
     * @param string|null $key Empty to remove it. It is never sent back.
     */
    public function updateText(?string $source = null, ?string $url = null, ?string $model = null, #[\SensitiveParameter] ?string $key = null): JSONResponse {
        try {
            $this->text->updateSettings($source, $url, $model, $key);
        } catch (InvalidArgumentException $e) {
            return new JSONResponse(['error' => $e->getMessage()], 400);
        }
        return new JSONResponse($this->text->getSettings());
    }

    /** Whether the saved server for texts answers a question, and what is wrong if not */
    public function checkText(): JSONResponse {
        return new JSONResponse($this->text->check());
    }
}
