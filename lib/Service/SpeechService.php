<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use InvalidArgumentException;
use OCP\Files\File;
use OCP\Http\Client\IClientService;
use OCP\TaskProcessing\IManager;
use OCP\TaskProcessing\ISynchronousProvider;
use OCP\TaskProcessing\TaskTypes\AudioToText;
use RuntimeException;

/**
 * Turns a finished recording into text, with the service the admin has chosen.
 */
class SpeechService {
    public const OFF = ServiceSettings::OFF;
    /** The speech recognition of another Nextcloud app */
    public const NEXTCLOUD = ServiceSettings::NEXTCLOUD;
    /** An OpenAI-compatible server, for example WhisperLiveKit */
    public const SERVER = ServiceSettings::SERVER;

    private const TASK = 'speech';
    private const ENDPOINT = '/audio/transcriptions';

    /** Plain "core:audio2text" has no times, so nobody could be matched to the text */
    private const TASK_TYPE = 'core:audio2text:subtitles';
    private const TIMEOUT_SECONDS = 3600;
    private const CHECK_TIMEOUT_SECONDS = 60;

    public function __construct(
        private ServiceSettings $settings,
        private IClientService $clientService,
        private IManager $taskManager,
        private TranscriptWriter $writer,
        private NextcloudTasks $tasks,
        private ServiceCheck $serviceCheck,
        private RecordingStorage $storage,
    ) {}

    /** @return array{source: string, url: string, model: string, hasKey: bool} */
    public function getSettings(): array {
        return $this->settings->read(self::TASK, self::OFF);
    }

    /**
     * Change one or more settings; omitted ones stay as they are.
     *
     * @throws InvalidArgumentException
     */
    public function updateSettings(?string $source, ?string $url, ?string $model, #[\SensitiveParameter] ?string $key): void {
        $this->settings->update(self::TASK, self::ENDPOINT, $source, $url, $model, $key);
    }

    /** The administrators want none, here or in the AI settings of Nextcloud. Not so if the one they have chosen is away. */
    public function isOff(): bool {
        $this->settings->refresh();
        return match ($this->getSettings()['source']) {
            self::SERVER => false,
            self::NEXTCLOUD => $this->tasks->isSwitchedOff(self::TASK_TYPE),
            default => true,
        };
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

    /** Whether the service gets the own words. The interface of Nextcloud has no field for them. */
    public function takesWords(): bool {
        return $this->getSettings()['source'] === self::SERVER && $this->isReady();
    }

    public function hasNextcloudProvider(): bool {
        return $this->tasks->isReady(self::TASK_TYPE) && $this->nextcloudProvider() !== null;
    }

    /**
     * What administrators have to know if it does not work. The similar task without times is easily taken for the right
     * one, so they get to know that it is there, but not enough.
     *
     * @return array{state: 'ready'|'soon'|'off'|'external'|'missing', hasPlain: bool} see NextcloudTasks;
     *   external: the app runs outside of Nextcloud (AppAPI)
     */
    public function nextcloudState(): array {
        $state = $this->tasks->state(self::TASK_TYPE);
        return [
            'state' => in_array($state, ['ready', 'soon'], true) && $this->nextcloudProvider() === null ? 'external' : $state,
            'hasPlain' => $this->tasks->isReady(AudioToText::ID),
        ];
    }

    /**
     * @return list<array{start: float, end: float, text: string, speaker: ?string}>
     * @param bool $tellVoicesApart Not needed if that was done while recording
     * @param string $extension Of the sound file, for example "mp3"
     * @param string $hint Words that may occur. The interface of Nextcloud has no field for it.
     * @throws ServiceOffException If there is no service any more. Then nothing was sent.
     * @throws RuntimeException If the service does not deliver text with times
     */
    public function transcribe(File $audio, string $userId, string $language, bool $tellVoicesApart, string $extension = 'webm', #[\SensitiveParameter] string $hint = ''): array {
        $this->settings->refresh();
        if ($this->getSettings()['source'] === self::NEXTCLOUD) {
            // Nextcloud only looks at that when it makes a task, and this is none
            if ($this->tasks->isSwitchedOff(self::TASK_TYPE)) {
                throw new ServiceOffException('Subtitles are switched off in the AI settings of Nextcloud');
            }
            try {
                return $this->askNextcloud($audio, $userId, $language);
            } catch (\Throwable $e) {
                // Without the previous exception and what it says: Nextcloud writes both into its log, with the arguments
                // of all functions. They contain the key and what was said.
                throw new RuntimeException('No app offers subtitles, or the one that does has failed: ' . get_class($e));
            }
        }
        $response = $this->askServer(fn () => $audio->fopen('r'), 'recording.' . $extension, $language, self::TIMEOUT_SECONDS, $tellVoicesApart, $hint);
        $segments = $this->writer->parseResponse($response) ?? throw new RuntimeException('The speech server returned no times');
        // Whoever takes that for silence gives up, and the sound is gone
        if ($segments === [] && (!empty($response['error']) || $this->hasWords($response['text'] ?? ''))) {
            throw new RuntimeException('The speech server returned an error, or a text without times');
        }
        return $segments;
    }

    /**
     * Send two short tones to the service, no voice.
     *
     * @return array{works: bool, problem?: string, status?: int} see ServiceCheck; 'nextcloud': the service of another app
     *   has reported an error, 'times': it has answered without times
     */
    public function check(string $userId): array {
        if ($this->getSettings()['source'] !== self::NEXTCLOUD) {
            return $this->serviceCheck->run(self::TASK, fn () => $this->askServer(fn () => $this->testSound(), 'check.wav', 'en', self::CHECK_TIMEOUT_SECONDS, true));
        }
        try {
            $subtitles = trim($this->storage->withTestSound($this->testSound(), fn (File $sound): string => $this->readSubtitles($sound, $userId, 'en')));
        } catch (\Throwable $e) {
            // What the service itself says is in the log already, if the other app writes it there
            return ['works' => false, 'problem' => 'nextcloud'];
        }
        // Nobody has said anything, so there may be no subtitles, but no plain text either
        $hasTimes = $subtitles === '' || str_starts_with($subtitles, 'WEBVTT') || $this->writer->parseSubtitles($subtitles) !== [];
        return $hasTimes ? ['works' => true] : ['works' => false, 'problem' => 'times'];
    }

    /** Two seconds as a WAV file, 16 kHz */
    private function testSound(): string {
        $sound = '';
        for ($i = 0; $i < 32000; $i++) {
            $sound .= pack('v', (int)(3000 * sin(2 * M_PI * ($i < 16000 ? 440 : 660) * $i / 16000)) & 0xFFFF);
        }
        return 'RIFF' . pack('V', 36 + strlen($sound)) . 'WAVEfmt ' . pack('VvvVVvv', 16, 1, 1, 16000, 32000, 2, 16)
            . 'data' . pack('V', strlen($sound)) . $sound;
    }

    /**
     * One request instead of a stored AI task: Nextcloud only accepts sound for
     * tasks that lies in the user's files, and would keep it with the task.
     */
    private function nextcloudProvider(): ?ISynchronousProvider {
        try {
            $provider = $this->taskManager->getPreferredProvider(self::TASK_TYPE);
            $chosen = $this->tasks->chosenProvider(self::TASK_TYPE);
            if ($chosen !== null && $provider->getId() !== $chosen) {
                // Changed a moment ago: the sound must not go to the one before
                foreach ($this->taskManager->getProviders() as $other) {
                    $provider = $other->getId() === $chosen ? $other : $provider;
                }
            }
        } catch (\Throwable) {
            return null; // unknown task type before Nextcloud 35, or no provider
        }
        return $provider instanceof ISynchronousProvider ? $provider : null;
    }

    private function askNextcloud(File $audio, string $userId, string $language): array {
        $subtitles = trim($this->readSubtitles($audio, $userId, $language));
        $segments = $this->writer->parseSubtitles($subtitles);
        // Without a voice there is nothing, or only the name of the format. Whatever else cannot be read is an error.
        return $segments !== [] || preg_match('/^(?:WEBVTT.*)?$/D', $subtitles) === 1 ? $segments : throw new RuntimeException('No subtitles');
    }

    private function hasWords(mixed $text): bool {
        return is_string($text) && preg_match('/[\p{L}\p{N}]/u', $text) === 1;
    }

    private function readSubtitles(File $audio, string $userId, string $language): string {
        $provider = $this->nextcloudProvider() ?? throw new RuntimeException('No app offers subtitles');
        $input = [...$provider->getOptionalInputShapeDefaults(), 'input' => $audio];
        $languages = array_map(fn ($value) => $value->getValue(), $provider->getOptionalInputShapeEnumValues()['language'] ?? []);
        if (in_array($language, $languages, true)) {
            $input['language'] = $language;
        }
        $output = $provider->process($userId, $input, fn (): bool => true)['output'] ?? throw new RuntimeException('No output');
        return is_string($output) ? $output : (string)$output->getData();
    }

    /**
     * See transcribe() for the exceptions. The number of the curl error says why there was no answer.
     *
     * @param callable(): (string|resource) $open Called again for a second try
     */
    private function askServer(callable $open, string $fileName, string $language, int $timeout, bool $tellVoicesApart, #[\SensitiveParameter] string $hint = ''): array {
        try {
            $answer = $this->sendSound($open, $fileName, $language, $timeout, $tellVoicesApart, $hint);
        } catch (ServiceOffException $e) {
            throw $e;
        } catch (\Throwable $e) {
            $reason = preg_match('/cURL error \d+/', $e->getMessage(), $match) ? " ($match[0])" : '';
            throw new RuntimeException('The speech server could not be reached: ' . get_class($e) . $reason);
        }
        return is_array($answer) ? $answer : throw new RuntimeException("The speech server answered with status $answer and no usable text", $answer);
    }

    /** @return array|int The answer, or the status if it is not usable */
    private function sendSound(callable $open, string $fileName, string $language, int $timeout, bool $tellVoicesApart, #[\SensitiveParameter] string $hint): array|int {
        $status = 0;
        // Only some servers can tell voices apart; the others refuse this format.
        // The other one has times for single words, better for people chosen by hand.
        foreach ($tellVoicesApart ? ['diarized_json', 'verbose_json'] : ['verbose_json'] as $format) {
            // A recording may have waited for hours, and the administrators may switch the service off at any time. The address stays stored then.
            $this->settings->refresh();
            $settings = $this->getSettings();
            if ($settings['source'] !== self::SERVER || $settings['url'] === '') {
                throw new ServiceOffException('There is no speech server any more');
            }
            $key = $this->settings->key(self::TASK);
            $response = $this->clientService->newClient()->post($settings['url'] . self::ENDPOINT, [
                'headers' => $key === '' ? [] : ['Authorization' => 'Bearer ' . $key],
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
}
