<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use InvalidArgumentException;
use OCA\Scribe\AppInfo\Application;
use OCP\Files\File;
use OCP\Http\Client\IClientService;
use OCP\IAppConfig;
use OCP\TaskProcessing\IManager;
use OCP\TaskProcessing\ISynchronousProvider;
use RuntimeException;

/**
 * Turns a finished recording into text, with the service the admin has chosen.
 */
class SpeechService {
    public const OFF = 'off';
    /** The speech recognition of another Nextcloud app */
    public const NEXTCLOUD = 'nextcloud';
    /** An OpenAI-compatible server, for example WhisperLiveKit */
    public const SERVER = 'server';

    /** Plain "core:audio2text" has no times, so nobody could be matched to the text */
    private const TASK_TYPE = 'core:audio2text:subtitles';
    private const TIMEOUT_SECONDS = 3600;
    private const CHECK_TIMEOUT_SECONDS = 60;

    public function __construct(
        private IAppConfig $config,
        private IClientService $clientService,
        private IManager $taskManager,
        private TranscriptWriter $writer,
    ) {}

    /** @return array{source: string, url: string, model: string, hasKey: bool} */
    public function getSettings(): array {
        return [
            'source' => $this->config->getValueString(Application::APP_ID, 'speech_source', self::OFF),
            'url' => $this->config->getValueString(Application::APP_ID, 'speech_url'),
            'model' => $this->config->getValueString(Application::APP_ID, 'speech_model'),
            'hasKey' => $this->key() !== '',
        ];
    }

    /**
     * Change one or more settings; omitted ones stay as they are.
     *
     * @throws InvalidArgumentException
     */
    public function updateSettings(?string $source, ?string $url, ?string $model, #[\SensitiveParameter] ?string $key): void {
        if ($source !== null && !in_array($source, [self::OFF, self::NEXTCLOUD, self::SERVER], true)) {
            throw new InvalidArgumentException('Unknown source');
        }
        if ($url !== null) {
            $url = $this->validateUrl($url);
            $current = $this->getSettings()['url'];
            // A stored key must not be sent to an address it was not entered for
            if ($key === null && $this->origin($url) !== $this->origin($current)) {
                $key = '';
            }
            $this->config->setValueString(Application::APP_ID, 'speech_url', $url);
        }
        if ($model !== null) {
            $this->config->setValueString(Application::APP_ID, 'speech_model', mb_substr(trim($model), 0, 200));
        }
        if ($key !== null) {
            // Sensitive values are encrypted in the database
            $this->config->setValueString(Application::APP_ID, 'speech_key', trim($key), sensitive: true);
        }
        if ($source !== null) {
            $this->config->setValueString(Application::APP_ID, 'speech_source', $source);
        }
    }

    /** Whether recordings can be turned into a better text */
    public function isReady(): bool {
        $settings = $this->getSettings();
        return match ($settings['source']) {
            self::SERVER => $settings['url'] !== '',
            self::NEXTCLOUD => $this->hasNextcloudProvider(),
            default => false,
        };
    }

    public function hasNextcloudProvider(): bool {
        return $this->nextcloudProvider() !== null;
    }

    /**
     * @return list<array{start: float, end: float, text: string, speaker: ?string}>
     * @param bool $tellVoicesApart Not needed if people were chosen while recording
     * @param string $extension Of the sound file, for example "mp3"
     * @param string $hint Words that may occur. The interface of Nextcloud has no field for it.
     * @throws RuntimeException If the service does not deliver text with times
     */
    public function transcribe(File $audio, string $userId, string $language, bool $tellVoicesApart, string $extension = 'webm', #[\SensitiveParameter] string $hint = ''): array {
        if ($this->getSettings()['source'] === self::NEXTCLOUD) {
            try {
                return $this->askNextcloud($audio, $userId, $language);
            } catch (\Throwable $e) {
                // Without the previous exception and what it says: Nextcloud writes both into its log, with the arguments
                // of all functions. They contain the key and what was said.
                throw new RuntimeException('No app offers subtitles, or the one that does has failed: ' . get_class($e));
            }
        }
        $response = $this->askServer(fn () => $audio->fopen('r'), 'recording.' . $extension, $language, self::TIMEOUT_SECONDS, $tellVoicesApart, $hint);
        return $this->writer->parseResponse($response)
            ?? throw new RuntimeException('The speech server returned no times');
    }

    /**
     * Send a second of silence to the server.
     *
     * @throws RuntimeException If it does not answer as expected
     */
    public function check(): void {
        $sound = str_repeat("\0", 32000);
        $wav = 'RIFF' . pack('V', 36 + strlen($sound)) . 'WAVEfmt ' . pack('VvvVVvv', 16, 1, 1, 16000, 32000, 2, 16)
            . 'data' . pack('V', strlen($sound)) . $sound;
        $this->askServer(fn () => $wav, 'check.wav', 'en', self::CHECK_TIMEOUT_SECONDS, true);
    }

    /**
     * One request instead of a stored AI task: Nextcloud only accepts sound for
     * tasks that lies in the user's files, and would keep it with the task.
     */
    private function nextcloudProvider(): ?ISynchronousProvider {
        try {
            $provider = $this->taskManager->getPreferredProvider(self::TASK_TYPE);
        } catch (\Throwable) {
            return null; // unknown task type before Nextcloud 35, or no provider
        }
        return $provider instanceof ISynchronousProvider ? $provider : null;
    }

    private function askNextcloud(File $audio, string $userId, string $language): array {
        $provider = $this->nextcloudProvider() ?? throw new RuntimeException('No app offers subtitles');
        $input = [...$provider->getOptionalInputShapeDefaults(), 'input' => $audio];
        $languages = array_map(fn ($value) => $value->getValue(), $provider->getOptionalInputShapeEnumValues()['language'] ?? []);
        if (in_array($language, $languages, true)) {
            $input['language'] = $language;
        }
        $output = $provider->process($userId, $input, fn (): bool => true)['output'] ?? '';
        return $this->writer->parseSubtitles(is_string($output) ? $output : (string)$output->getData());
    }

    /**
     * See transcribe() for the exceptions. The number of the curl error says why there was no answer.
     *
     * @param callable(): (string|resource) $open Called again for a second try
     */
    private function askServer(callable $open, string $fileName, string $language, int $timeout, bool $tellVoicesApart, #[\SensitiveParameter] string $hint = ''): array {
        try {
            $answer = $this->sendSound($open, $fileName, $language, $timeout, $tellVoicesApart, $hint);
        } catch (\Throwable $e) {
            $reason = preg_match('/cURL error \d+/', $e->getMessage(), $match) ? " ($match[0])" : '';
            throw new RuntimeException('The speech server could not be reached: ' . get_class($e) . $reason);
        }
        return is_array($answer) ? $answer : throw new RuntimeException("The speech server answered with status $answer and no usable text", $answer);
    }

    /** @return array|int The answer, or the status if it is not usable */
    private function sendSound(callable $open, string $fileName, string $language, int $timeout, bool $tellVoicesApart, #[\SensitiveParameter] string $hint): array|int {
        $settings = $this->getSettings();
        $url = $settings['url'] . '/audio/transcriptions';
        $status = 0;
        // Only some servers can tell voices apart; the others refuse this format.
        // The other one has times for single words, better for people chosen by hand.
        foreach ($tellVoicesApart ? ['diarized_json', 'verbose_json'] : ['verbose_json'] as $format) {
            $response = $this->clientService->newClient()->post($url, [
                'headers' => $this->key() === '' ? [] : ['Authorization' => 'Bearer ' . $this->key()],
                'multipart' => [
                    ['name' => 'file', 'contents' => $open(), 'filename' => $fileName],
                    ['name' => 'model', 'contents' => $settings['model'] ?: 'whisper-1'],
                    ['name' => 'language', 'contents' => $language],
                    ['name' => 'response_format', 'contents' => $format],
                    ...($hint === '' ? [] : [['name' => 'prompt', 'contents' => $hint]]),
                    ...($format === 'verbose_json' ? [
                        ['name' => 'timestamp_granularities[]', 'contents' => 'word'],
                        ['name' => 'timestamp_granularities[]', 'contents' => 'segment'],
                    ] : []),
                ],
                'timeout' => $timeout,
                'http_errors' => false,
                // The sound goes to the address the admin has entered, not to another one
                'allow_redirects' => false,
                // Set by the admin, usually a server in the same network
                'nextcloud' => ['allow_local_address' => true],
            ]);
            $status = $response->getStatusCode();
            $data = $status === 200 ? json_decode((string)$response->getBody(), true) : null;
            if (is_array($data) && is_array($data['segments'] ?? null)) {
                return $data;
            }
            if (!in_array($status, [200, 400, 422], true)) {
                break;
            }
        }
        return $status;
    }

    private function key(): string {
        return $this->config->getValueString(Application::APP_ID, 'speech_key');
    }

    private function origin(string $url): string {
        $parts = parse_url($url) ?: [];
        return implode(':', [$parts['scheme'] ?? '', $parts['host'] ?? '', $parts['port'] ?? '']);
    }

    /** @return string Without a slash at the end, always with the version */
    private function validateUrl(string $url): string {
        $url = rtrim(trim($url), '/');
        if ($url === '') {
            return '';
        }
        $parts = parse_url($url);
        if (!filter_var($url, FILTER_VALIDATE_URL) || !in_array($parts['scheme'] ?? '', ['http', 'https'], true)
            || isset($parts['user']) || isset($parts['query']) || isset($parts['fragment'])) {
            throw new InvalidArgumentException('Invalid address');
        }
        $url = preg_replace('#/audio/transcriptions$#', '', $url);
        return preg_match('#/v\d+$#', $url) ? $url : $url . '/v1';
    }
}
