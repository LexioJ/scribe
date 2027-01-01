<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\PathValidator;
use OCA\Scribe\Service\URLValidator;
use OCP\Config\IUserConfig;
use OCP\Files\InvalidPathException;
use OCP\IAppConfig;
use OCP\IConfig;
use InvalidArgumentException;

class ConfigService {
    public function __construct(
        private IConfig $config,
        private PathValidator $pathValidator,
        private URLValidator $urlValidator,
        private ProviderService $providerService,
        private WordList $wordList,
        private IAppConfig $appConfig,
        private IUserConfig $userConfig,
    ) {}

    /** The speech recognition the administrators have chosen, null as long as nobody has */
    public function getProvider(): ?string {
        return $this->providerService->getProvider();
    }

    /**
     * Set the transcription provider
     *
     * @param string $provider Provider identifier
     */
    public function setProvider(string $provider): void {
        $this->providerService->setProvider($provider);
    }

    /**
     * WebSocket URL of the WhisperLiveKit server
     *
     * @return string Empty if no server is configured
     */
    public function getWsUrl(): string {
        // Set on the admin page; ws_url is the older key
        $endpoint = $this->config->getAppValue(Application::APP_ID, 'whisperlivekit_endpoint', '');
        return $endpoint !== '' ? $endpoint : $this->config->getAppValue(Application::APP_ID, 'ws_url', '');
    }

    /**
     * @param string $url Empty to remove the server
     * @throws InvalidArgumentException If the address is invalid
     */
    public function setWsUrl(string $url): void {
        $validated = trim($url) === '' ? '' : $this->urlValidator->validateWebSocketURL($url);
        $this->config->setAppValue(Application::APP_ID, 'whisperlivekit_endpoint', $validated);
        $this->config->deleteAppValue(Application::APP_ID, 'ws_url');
    }

    /** @return string Name set by the admin, empty to use the one from the theming */
    public function getPlatformName(): string {
        return $this->config->getAppValue(Application::APP_ID, 'platform_name', '');
    }

    public function setPlatformName(string $name): void {
        $name = preg_replace('/[\p{C}\s]+/u', ' ', mb_scrub($name, 'UTF-8')) ?? '';
        $this->config->setAppValue(Application::APP_ID, 'platform_name', mb_substr(trim($name), 0, 60));
    }

    public function getRequireConsent(): bool {
        return $this->config->getAppValue(Application::APP_ID, 'require_consent', 'true') === 'true';
    }

    public function setRequireConsent(bool $require): void {
        $this->config->setAppValue(Application::APP_ID, 'require_consent', $require ? 'true' : 'false');
    }

    /** Off unless the admin wants it: speaking times can be used to judge people */
    public function getShowOverview(): bool {
        return $this->config->getAppValue(Application::APP_ID, 'show_overview', 'false') === 'true';
    }

    public function setShowOverview(bool $show): void {
        $this->config->setAppValue(Application::APP_ID, 'show_overview', $show ? 'true' : 'false');
    }

    /** Whether browsers keep a recording, encrypted, until it is stored on the server */
    public function getKeepsUnsent(): bool {
        return $this->config->getAppValue(Application::APP_ID, 'keep_unsent', 'true') === 'true';
    }

    public function setKeepsUnsent(bool $keeps): void {
        $this->config->setAppValue(Application::APP_ID, 'keep_unsent', $keeps ? 'true' : 'false');
    }

    /** For jobs in the background: such a process may have read the settings long ago, see ServiceSettings::refresh() */
    public function refresh(string $userId): void {
        $this->appConfig->clearCache();
        $this->userConfig->clearCache($userId);
    }

    /** Whether Scribe can be opened without a connection. Switched off, browsers forget what they have kept for it, see WorkerController */
    public function getStartsOffline(): bool {
        return $this->config->getAppValue(Application::APP_ID, 'starts_offline', 'true') === 'true';
    }

    public function setStartsOffline(bool $starts): void {
        $this->config->setAppValue(Application::APP_ID, 'starts_offline', $starts ? 'true' : 'false');
    }

    /** @return list<array{word: string, heard: list<string>}> Words of the organisation */
    public function getWords(): array {
        return $this->readWords($this->config->getAppValue(Application::APP_ID, 'words', '[]'));
    }

    public function setWords(#[\SensitiveParameter] array $words): void {
        $this->config->setAppValue(Application::APP_ID, 'words', json_encode($this->wordList->clean($words), JSON_THROW_ON_ERROR));
    }

    /** @return list<array{word: string, heard: list<string>}> Only the user's own words */
    public function getUserWords(string $userId): array {
        return $this->readWords($this->config->getUserValue($userId, Application::APP_ID, 'words', '[]'));
    }

    public function setUserWords(string $userId, #[\SensitiveParameter] array $words): void {
        $this->config->setUserValue($userId, Application::APP_ID, 'words', json_encode($this->wordList->clean($words), JSON_THROW_ON_ERROR));
    }

    /**
     * @param ?array $before What the page had loaded, see WordList::merge()
     * @throws InvalidArgumentException If it cannot be stored
     */
    public function changeUserWords(string $userId, #[\SensitiveParameter] array $words, #[\SensitiveParameter] ?array $before): void {
        $this->setUserWords($userId, $this->wordList->merge($this->getUserWords($userId), $words, $before));
    }

    /** @throws InvalidArgumentException If it cannot be stored */
    public function addUserWord(string $userId, #[\SensitiveParameter] string $word, #[\SensitiveParameter] string $heard): void {
        $this->setUserWords($userId, $this->wordList->add($this->getUserWords($userId), $word, $heard));
    }

    /** @return list<array{word: string, heard: list<string>}> The user's own words come last, so they win */
    public function getAllWords(string $userId): array {
        return [...$this->getWords(), ...$this->getUserWords($userId)];
    }

    private function readWords(string $json): array {
        $words = json_decode($json, true);
        return is_array($words) ? $this->wordList->clean($words) : [];
    }

    public function getUserLanguage(string $userId): string {
        // Without a choice in Scribe, the language of the Nextcloud interface is the best guess
        $interfaceLanguage = $this->config->getUserValue($userId, 'core', 'lang', '')
            ?: $this->config->getSystemValueString('default_language', 'en');
        $language = $this->config->getUserValue($userId, Application::APP_ID, 'language', substr($interfaceLanguage, 0, 2));
        return $this->validateLanguage($language);
    }

    public function setUserLanguage(string $userId, string $language): void {
        $validated = $this->validateLanguage($language);
        $this->config->setUserValue($userId, Application::APP_ID, 'language', $validated);
    }

    public function getUserTranscriptionMode(string $userId): string {
        return $this->config->getUserValue($userId, Application::APP_ID, 'transcription_mode', 'auto');
    }

    public function setUserTranscriptionMode(string $userId, string $mode): void {
        $validModes = ['auto', 'offline', 'server'];
        if (!in_array($mode, $validModes)) {
            throw new InvalidArgumentException('Invalid transcription mode');
        }
        $this->config->setUserValue($userId, Application::APP_ID, 'transcription_mode', $mode);
    }

    public function getDefaultFolder(string $userId): string {
        $folder = $this->config->getUserValue($userId, Application::APP_ID, 'default_folder', '/Scribe');
        try {
            return $this->pathValidator->validateFolder($folder);
        } catch (InvalidPathException $e) {
            // If stored path is invalid, return default
            return '/Scribe';
        }
    }

    public function setDefaultFolder(string $userId, string $folder): void {
        $validated = $this->pathValidator->validateFolder($folder);
        $this->config->setUserValue($userId, Application::APP_ID, 'default_folder', $validated);
    }

    /**
     * Validate language code format
     *
     * @param string $language The language code to validate
     * @return string The validated language code
     * @throws InvalidArgumentException If language code is invalid
     */
    private function validateLanguage(string $language): string {
        // Trim whitespace
        $language = trim($language);

        // Check for empty language
        if ($language === '') {
            throw new InvalidArgumentException('Language code cannot be empty');
        }

        // Check length (ISO 639-1 codes are 2-3 chars, with optional region)
        if (strlen($language) > 10) {
            throw new InvalidArgumentException('Language code exceeds maximum length');
        }

        // Check for null bytes
        if (str_contains($language, "\0")) {
            throw new InvalidArgumentException('Null byte detected in language code');
        }

        // Validate format: ISO 639-1 code (2-3 letters) with optional region (e.g., 'en', 'en-US')
        if (!preg_match('/^[a-zA-Z]{2,3}(?:[-_][a-zA-Z]{2,4})?$/', $language)) {
            throw new InvalidArgumentException('Invalid language code format. Expected format: en, en-US, zh-CN');
        }

        return $language;
    }

    /** The page asks again for the same minutes if nobody has answered. Only the last ones, and only for some minutes. */
    private const MINUTES_SECONDS = 1800;

    public function rememberMinutes(string $userId, string $attempt, int $fileId): void {
        $this->config->setUserValue($userId, Application::APP_ID, 'last_minutes', json_encode([$attempt, $fileId, time()], JSON_THROW_ON_ERROR));
    }

    /** @return int the document this very try has made, 0 if it has made none */
    public function minutesOf(string $userId, string $attempt): int {
        $last = json_decode($this->config->getUserValue($userId, Application::APP_ID, 'last_minutes', ''), true);
        [$own, $fileId, $time] = is_array($last) && count($last) === 3 ? $last : ['', 0, 0];
        return $own === $attempt && $time > time() - self::MINUTES_SECONDS ? (int)$fileId : 0;
    }
}
