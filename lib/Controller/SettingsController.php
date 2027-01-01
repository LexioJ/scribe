<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\ConfigService;
use OCA\Scribe\Service\SpeechService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;
use OCP\IUserSession;

class SettingsController extends Controller {
    public function __construct(
        IRequest $request,
        private ConfigService $configService,
        private SpeechService $speech,
        private IUserSession $userSession,
        private ?string $userId,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    #[NoAdminRequired]
    public function get(): JSONResponse {
        // Verify user is authenticated
        if (!$this->userSession->isLoggedIn()) {
            return new JSONResponse(['error' => 'Authentication required'], 401);
        }

        // Verify userId matches authenticated user
        if ($this->userId === null) {
            return new JSONResponse(['error' => 'User not authenticated'], 401);
        }

        $authenticatedUser = $this->userSession->getUser()->getUID();
        if ($authenticatedUser !== $this->userId) {
            return new JSONResponse(['error' => 'Unauthorized'], 403);
        }

        try {
            return new JSONResponse([
                'wsUrl' => $this->configService->getWsUrl(),
                'provider' => $this->configService->getProvider(),
                'language' => $this->configService->getUserLanguage($this->userId),
                'defaultFolder' => $this->configService->getDefaultFolder($this->userId),
                'requireConsent' => $this->configService->getRequireConsent(),
                'transcriptionMode' => $this->configService->getUserTranscriptionMode($this->userId),
                // A page may have been open for days. It asks with every start of a recording, see settingsNow.js.
                'improvesTranscripts' => $this->speech->isReady(),
                'allWords' => $this->configService->getAllWords($this->userId),
            ]);
        } catch (\Exception $e) {
            return new JSONResponse(['error' => 'Failed to retrieve settings'], 500);
        }
    }

    #[NoAdminRequired]
    public function update(
        ?string $language = null,
        ?string $defaultFolder = null,
        ?string $transcriptionMode = null,
        #[\SensitiveParameter] ?array $words = null,
        #[\SensitiveParameter] ?array $wordsBefore = null,
    ): JSONResponse {
        // Verify user is authenticated
        if (!$this->userSession->isLoggedIn()) {
            return new JSONResponse(['error' => 'Authentication required'], 401);
        }

        // Verify userId matches authenticated user
        if ($this->userId === null) {
            return new JSONResponse(['error' => 'User not authenticated'], 401);
        }

        $authenticatedUser = $this->userSession->getUser()->getUID();
        if ($authenticatedUser !== $this->userId) {
            return new JSONResponse(['error' => 'Unauthorized'], 403);
        }

        // Validate language format if provided
        if ($language !== null) {
            if (empty($language)) {
                return new JSONResponse(['error' => 'Language cannot be empty'], 400);
            }
            // Allow common language formats: xx, xx-YY, xx_YY
            if (!preg_match('/^[a-z]{2}([_-][A-Z]{2})?$/', $language)) {
                return new JSONResponse(['error' => 'Invalid language format'], 400);
            }
        }

        // Validate default folder path if provided
        if ($defaultFolder !== null) {
            // Remove leading slash but prevent directory traversal
            $defaultFolder = ltrim($defaultFolder, '/');
            if (str_contains($defaultFolder, '..')) {
                return new JSONResponse(['error' => 'Invalid folder path'], 400);
            }
        }

        // Validate transcription mode if provided
        if ($transcriptionMode !== null) {
            $validModes = ['auto', 'offline', 'server'];
            if (!in_array($transcriptionMode, $validModes)) {
                return new JSONResponse(['error' => 'Invalid transcription mode'], 400);
            }
        }

        try {
            if ($language !== null) {
                $this->configService->setUserLanguage($this->userId, $language);
            }
            if ($defaultFolder !== null) {
                $this->configService->setDefaultFolder($this->userId, $defaultFolder);
            }
            if ($transcriptionMode !== null) {
                $this->configService->setUserTranscriptionMode($this->userId, $transcriptionMode);
            }
            if ($words !== null) {
                $this->configService->changeUserWords($this->userId, $words, $wordsBefore);
            }
            return new JSONResponse(['success' => true, 'words' => $this->configService->getUserWords($this->userId), 'allWords' => $this->configService->getAllWords($this->userId)]);
        } catch (\OCP\Files\InvalidPathException $e) {
            return new JSONResponse(['error' => 'Invalid folder path: ' . $e->getMessage()], 400);
        } catch (\InvalidArgumentException $e) {
            return new JSONResponse(['error' => $e->getMessage()], 400);
        } catch (\Exception $e) {
            return new JSONResponse(['error' => 'Failed to update settings'], 500);
        }
    }

    /**
     * Remember a word that was corrected in a transcript.
     *
     * @param string $heard What Scribe wrote instead
     */
    #[NoAdminRequired]
    public function addWord(#[\SensitiveParameter] string $word, #[\SensitiveParameter] string $heard): JSONResponse {
        $userId = (string)$this->userId;
        $before = $this->configService->getUserWords($userId);
        try {
            $this->configService->addUserWord($userId, $word, $heard);
        } catch (\InvalidArgumentException $e) {
            return new JSONResponse(['error' => $e->getMessage()], 400);
        }
        return new JSONResponse(['allWords' => $this->configService->getAllWords($userId), 'words' => $this->configService->getUserWords($userId), 'before' => $before]);
    }
}
