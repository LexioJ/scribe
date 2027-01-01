<?php
// Run with: php tests/php/speechServer.php    What goes to the speech server, and what gets into the log if it does not work
declare(strict_types=1);
namespace OCP { interface IAppConfig {} interface IConfig {} }
namespace OCP\Http\Client { interface IClientService {} interface IResponse {} }
namespace OCP\TaskProcessing { interface IManager {} interface ISynchronousProvider {} }
namespace OCP\L10N { interface IFactory {} }
namespace OCP\BackgroundJob { interface IJobList {} }
namespace OCP { interface IL10N {} }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Db {
    class Recording {
        const WAITING = 'waiting'; const RUNNING = 'running'; const READY = 'ready';
        public function getId(): int { return 1; } public function getUserId(): string { return 'emma'; }
        public function getFileId(): ?int { return 7; } public function getUpdated(): int { return 0; }
        public function getAttempts(): int { return 0; } public function setAttempts(int $n): void {} public function setUpdated(int $n): void {} public function setStatus(string $s): void {}
        public function getDetails(): string { return '{}'; }
        public function readDetails(): array { return ($GLOBALS['more'] ?? []) + ['turns' => [], 'live' => [], 'language' => 'de', 'hasHeadings' => true, 'isEdited' => false]; }
    }
    class RecordingMapper {
        public array $ready = [];
        public function claim(): bool { return true; } public function update(): void {} public function find(): Recording { return new class extends Recording { public function getStatus(): string { return self::RUNNING; } }; }
        public function findByStatus(string $status): array { return $status === 'ready' ? $this->ready : []; } public function findCreatedBefore(int $time): array { return []; }
    }
}
namespace OCA\Scribe\Service {
    class ConfigService { public function getUserTranscriptionMode(string $user): string { return 'auto'; } public function refresh(string $user): void {} public function getAllWords(string $user): array { return [['word' => 'OWNWORD', 'heard' => []]]; } }
    class RecordingStorage {
        public function audio(int $id): object { return new class implements \OCP\Files\File { public function fopen(string $mode) { return fopen('php://temp', $mode); } }; }
        public function finish(int $id, string $text): void { if (($GLOBALS['stored'] ?? null) === null) throw new \RuntimeException('The storage is full'); $GLOBALS['stored'] = $text; }
    }
    class TextSessions { public function isOpen(): bool { return true; } }
}
namespace {
    use OCA\Scribe\Db\{Recording, RecordingMapper};
    use OCA\Scribe\Service\{ConfigService, RecordingStorage, ReworkService, SpeechService, TranscriptWriter, WordList};

    require __DIR__ . '/stubs/nextcloud.php';
    spl_autoload_register(function (string $class): void { if (str_starts_with($class, 'OCA\Scribe\\')) require REPO . '/lib/' . strtr(substr($class, 11), '\\', '/') . '.php'; });
    // Containers of PHP come without a php.ini, and then exceptions know all arguments
    ini_set('zend.exception_ignore_args', '0');

    $nextcloud = new class implements OCP\IAppConfig, OCP\Http\Client\IClientService, OCP\TaskProcessing\IManager {
        public function clearCache(bool $reload = false): void {}
        public string $source = 'server';
        public array $requests = [];
        public $answer;
        public function getValueString(string $app, string $key, string $default = ''): string { return ['speech_source' => $this->source, 'speech_url' => 'https://s.example.org/v1', 'speech_key' => 'KEY'][$key] ?? $default; }
        public function newClient(): object { return $this; }
        public function post(string $url, array $options): object { $this->requests[] = [$url, $options]; return ($this->answer)($options); }
        public function getPreferredProvider(string $type): object {
            return new class($this->answer) implements OCP\TaskProcessing\ISynchronousProvider {
                public function __construct(private $answer) {}
                public function getOptionalInputShapeDefaults(): array { return []; }
                public function getOptionalInputShapeEnumValues(): array { return []; }
                public function process(?string $user, array $input, callable $report): array { return ($this->answer)(['key' => 'KEY']); }
            };
        }
    };
    /** With the stand-in for everything that belongs to Nextcloud */
    $build = function (string $class) use (&$build, $nextcloud): object {
        $parameters = (new ReflectionClass($class))->getConstructor()?->getParameters() ?? [];
        return new $class(...array_map(fn ($parameter) => str_starts_with($type = $parameter->getType()->getName(), 'OCA\\') ? $build($type) : $nextcloud, $parameters));
    };
    $speech = $build(SpeechService::class);
    $reply = fn (int $status, string $body = '') => fn () => new class($status, $body) implements OCP\Http\Client\IResponse {
        public function __construct(private int $status, private string $body) {}
        public function getStatusCode(): int { return $this->status; } public function getBody(): string { return $this->body; }
    };
    $transcribe = function () use ($speech): ?Throwable {
        try { $speech->transcribe((new RecordingStorage())->audio(1), 'emma', 'de', false, 'webm', 'OWNWORD.'); return null; } catch (Throwable $e) { return $e; }
    };
    /** What Nextcloud would write into its log about an exception */
    $encode = function (mixed $value) use (&$encode): string {
        $parts = is_object($value) ? get_object_vars($value) : $value; // of objects only what is public, as Nextcloud does
        return is_array($parts) ? implode(' ', array_map($encode, $parts)) : (is_scalar($parts) ? (string)$parts : '');
    };
    $listArguments = function (?Throwable $e) use (&$listArguments, $encode): string { return $e === null ? '' : $e->getMessage() . $encode(array_column($e->getTrace(), 'args')) . $listArguments($e->getPrevious()); };
    $findSecrets = fn (string $text): array => array_values(array_filter(['KEY', 'OWNWORD', 'SPOKEN'], fn (string $secret): bool => str_contains($text, $secret)));

    $nextcloud->answer = $reply(200, '{"segments":[{"start":0,"end":1,"text":"Hallo."}]}');
    check('it works', null, $transcribe());
    [[, $options]] = $nextcloud->requests;
    check('with the key', 'Bearer KEY', $options['headers']['Authorization']);
    check('the sound does not follow a redirection to another address', false, $options['allow_redirects']);
    $nextcloud->answer = $reply(307);
    check('a redirection is an error', 307, $transcribe()->getCode());

    $nextcloud->answer = fn (array $options) => throw new RuntimeException('cURL error 7: SPOKEN');
    $error = $transcribe();
    check('nobody there: neither key nor words get into the log', [], $findSecrets($listArguments($error)));
    check('… but the reason does', true, str_contains($error->getMessage(), 'cURL error 7') && !$error->getPrevious());
    $nextcloud->source = 'nextcloud';
    check('the same for the speech recognition of another app', [], $findSecrets($listArguments($transcribe())));
    $nextcloud->source = 'server';

    $log = new class($listArguments) implements Psr\Log\LoggerInterface {
        public function __construct(private $listArguments) {}
        public string $text = '';
        public function warning($m, array $c = []) { $this->text .= $m . ($this->listArguments)($c['exception'] ?? null); }
        public function debug($m, array $c = []) {}
    };
    $time = new class implements OCP\AppFramework\Utility\ITimeFactory { public function getTime(): int { return 1; } };
    $jobs = new class implements OCP\BackgroundJob\IJobList { public function scheduleAfter(): void {} };
    $languages = new class implements OCP\L10N\IFactory { public function get(): object { return new class implements OCP\IL10N { public function t(string $text): string { return $text; } }; } };
    $config = new class implements OCP\IConfig { public function getUserValue(): string { return 'de'; } };
    $mapper = new RecordingMapper();
    $rework = (new ReflectionClass(ReworkService::class))->newInstanceWithoutConstructor();
    foreach (['mapper' => $mapper, 'storage' => new RecordingStorage(), 'speech' => $speech, 'writer' => new TranscriptWriter(), 'settings' => new ConfigService(), 'wordList' => new WordList(), 'jobList' => $jobs, 'l10nFactory' => $languages, 'config' => $config, 'time' => $time, 'logger' => $log, 'sessions' => new OCA\Scribe\Service\TextSessions()] as $name => $value) (new ReflectionProperty(ReworkService::class, $name))->setValue($rework, $value);
    $nextcloud->answer = $reply(200, '{"segments":[{"start":0,"end":1,"text":"SPOKEN words."}]}');
    $rework->run(new Recording());
    check('the storage is full: the log says so', true, str_contains($log->text, 'The storage is full'));
    check('… without the text', [], $findSecrets($log->text));

    $nextcloud->answer = $reply(200, '{"segments":[{"start":100,"end":103.4,"text":"Das war es."},{"start":103.4,"end":131,"text":"Das war es."},{"start":140,"end":141,"text":"Vielen Dank."}]}');
    foreach (['measured' => [['duration' => 104.5], 1, 0], 'a whole number' => [['duration' => 104], 1, 0], 'unknown' => [['duration' => null], 2, 1], 'a job from before the update' => [[], 2, 1]] as $name => [$more, $last, $behind]) {
        $stored = '';
        $rework->run(new Recording());
        check("the length of the sound is $name: text behind it", [$last, $behind], [substr_count($stored, 'Das war es.'), substr_count($stored, 'Vielen Dank.')]);
    }

    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
