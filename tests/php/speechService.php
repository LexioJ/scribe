<?php
// Run with: php tests/php/speechService.php    What administrators get to know about the speech recognition of other apps
declare(strict_types=1);
namespace OCP { interface IAppConfig {} }
namespace OCP\Http\Client { interface IClientService {} }
namespace OCP\TaskProcessing { interface IManager {} interface ISynchronousProvider {} }
namespace OCP\TaskProcessing\TaskTypes { class AudioToText { const ID = 'core:audio2text'; } }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCP\Files { class NotFoundException extends \Exception {} interface IAppData {} }
namespace OCP { interface IConfig {} }
namespace {
    use OCA\Scribe\Service\{NextcloudTasks, RecordingStorage, ServiceCheck, ServiceSettings, SpeechService, TranscriptWriter};
    use OCP\Files\File;

    require __DIR__ . '/stubs/nextcloud.php';
    foreach (['ServiceSettings', 'NextcloudTasks', 'ServiceCheck', 'RecordingStorage', 'WordList', 'TranscriptWriter', 'ServiceOffException', 'SpeechService'] as $file) require REPO . "/lib/Service/$file.php";

    const SUBTITLES = 'core:audio2text:subtitles';
    const PLAIN = 'core:audio2text';
    $config = new class implements OCP\IAppConfig {
        /** As in Nextcloud: a process reads the settings once, and what others change later it only sees after clearCache() */
        public array $stored = [];
        public bool $isRunning = false;
        public int $cleared = 0;
        public function clearCache(bool $reload = false): void { $this->cleared++; if ($this->isRunning) $this->values = $this->stored; }
        public array $values = ['speech_source' => 'nextcloud'];
        public function getValueString(string $app, string $key, string $default = '', bool $lazy = false): string { return $this->values[$key] ?? $default; }
    };
    $manager = new class implements OCP\TaskProcessing\IManager {
        public array $offered = [];
        public array $off = [];
        public bool $isExternal = false;
        /** What Nextcloud remembers for a minute, null: the same as now */
        public ?array $remembered = null;
        public $process;
        public function getAvailableTaskTypes(bool $showDisabled = false): array { return array_fill_keys($showDisabled ? $this->offered : $this->remembered ?? array_diff($this->offered, $this->off), []); }
        /** As in Nextcloud: whether the task is switched off does not matter here */
        public function getPreferredProvider(string $type): object {
            if (!in_array($type, $this->offered, true)) throw new Exception('No matching provider found');
            return $this->isExternal ? new stdClass() : $this->provider('first', $this->process);
        }
        public $other;
        public function getProviders(): array { return ['first' => $this->provider('first', $this->process), 'second' => $this->provider('second', $this->other)]; }
        private function provider(string $id, $process): object {
            return new class($id, $process) implements OCP\TaskProcessing\ISynchronousProvider {
                public function __construct(private string $id, private $answer) {}
                public function getId(): string { return $this->id; }
                public function getOptionalInputShapeDefaults(): array { return ['format' => 'srt']; }
                public function getOptionalInputShapeEnumValues(): array { return []; }
                public function process(?string $userId, array $input, callable $report): array { return ['output' => ($this->answer)($userId, $input)]; }
            };
        }
    };
    /** The app storage with one folder, and the same files as Nextcloud shows them to other apps */
    $files = new class implements OCP\Files\IAppData, OCP\Files\IRootFolder {
        public array $sounds = [];
        public array $seen = [];
        private bool $hasFolder = false;
        public function getFolder(string $name): object { return $this->hasFolder ? $this : throw new OCP\Files\NotFoundException(); }
        public function newFolder(string $name): object { $this->hasFolder = true; return $this; }
        public function newFile(string $name, string $content): object {
            $this->sounds[$name] = $content;
            $this->seen[] = $content;
            return new class($this, $name) { public function __construct(private $files, private string $name) {} public function delete(): void { unset($this->files->sounds[$this->name]); } };
        }
        public function get(string $path): object { return new class($path) implements File { public function __construct(public string $path) {} }; }
        public function getUserFolder(string $u) {}
    };
    $http = new class implements OCP\Http\Client\IClientService {
        public $answer;
        public function newClient(): object { return $this; }
        public function post(string $url, array $options): object { return ($this->answer)($options); }
        public function get(string $url, array $options): object { return ($this->answer)($options); }
    };
    $reply = fn (int $status, string $body) => new class($status, $body) {
        public function __construct(private int $status, private string $body) {}
        public function getStatusCode(): int { return $this->status; }
        public function getBody(): string { return $this->body; }
    };
    $settings = new ServiceSettings($config);
    $system = new class implements OCP\IConfig { public function getSystemValueString(string $key): string { return 'abc'; } };
    $service = new SpeechService($settings, $http, $manager, new TranscriptWriter(...array_fill(0, (new ReflectionClass(TranscriptWriter::class))->getConstructor()?->getNumberOfParameters() ?? 0, null)), new NextcloudTasks($manager, $config), new ServiceCheck($settings, $http), new RecordingStorage($files, $files, $system, new class implements Psr\Log\LoggerInterface { public function error($m, array $c = []) {} public function warning($m, array $c = []) {} public function debug($m, array $c = []) {} }));
    foreach ([
        ['both', [PLAIN, SUBTITLES], [], false, 'ready', true],
        ['only subtitles', [SUBTITLES], [], false, 'ready', false],
        ['both offered, plain transcription switched off', [PLAIN, SUBTITLES], [PLAIN], false, 'ready', false],
        ['both offered, subtitles switched off', [PLAIN, SUBTITLES], [SUBTITLES], false, 'off', true],
        ['both switched off', [PLAIN, SUBTITLES], [PLAIN, SUBTITLES], false, 'off', false],
        ['only plain transcription, for example before Nextcloud 35', [PLAIN], [], false, 'missing', true],
        ['nothing', [], [], false, 'missing', false],
        ['an app outside of Nextcloud', [PLAIN, SUBTITLES], [], true, 'external', true],
    ] as [$name, $manager->offered, $manager->off, $manager->isExternal, $state, $hasPlain]) {
        $config->values['ai.taskprocessing_type_preferences'] = json_encode(array_fill_keys($manager->off, false));
        check($name, [['state' => $state, 'hasPlain' => $hasPlain], $state === 'ready'], [$service->nextcloudState(), $service->isReady()]);
    }

    [$manager->offered, $manager->off, $manager->isExternal] = [[PLAIN, SUBTITLES], [], false];
    $manager->remembered = [PLAIN];
    check('just switched on: Nextcloud needs up to a minute to notice it', ['soon', false], [$service->nextcloudState()['state'], $service->isReady()]);
    $manager->remembered = null;
    check('own words: Nextcloud has no field for them', [true, false], [$service->isReady(), $service->takesWords()]);
    foreach ([['', false], ['https://speech.example/v1', true]] as [$url, $isTaken]) {
        $config->values = ['speech_source' => 'server', 'speech_url' => $url] + $config->values;
        check("own words: a server" . ($url === '' ? ' without an address' : ''), $isTaken, $service->takesWords());
        unset($config->values['speech_url']);
    }
    $config->values['speech_source'] = 'off';
    check('own words: nobody gets them', false, $service->takesWords());
    $config->values['speech_source'] = 'nextcloud';
    $config->values['ai.taskprocessing_type_preferences'] = json_encode([SUBTITLES => false, PLAIN => true]);
    $manager->remembered = [PLAIN, SUBTITLES];
    check('just switched off', 'off', $service->nextcloudState()['state']);
    unset($config->values['ai.taskprocessing_type_preferences']);
    $manager->remembered = null;

    // A recording waits, and the administrators change something in the AI settings of Nextcloud
    $asked = [];
    $manager->process = function () use (&$asked) { $asked[] = 'first'; return "1\n00:00:00,000 --> 00:00:02,000\nHallo"; };
    $send = function () use ($service): string { try { $service->transcribe(new class implements File {}, 'emma', 'de', false); return 'text'; } catch (\Throwable $e) { return (new ReflectionClass($e))->getShortName(); } };
    check('subtitles are switched on: the sound is sent', ['text', ['first'], false], [$send(), $asked, $service->isOff()]);
    $config->values['ai.taskprocessing_type_preferences'] = json_encode([SUBTITLES => false]);
    check('switched off there while it waited: it is not', ['ServiceOffException', ['first'], true], [$send(), $asked, $service->isOff()]);
    unset($config->values['ai.taskprocessing_type_preferences']);
    $config->values['ai.taskprocessing_provider_preferences'] = json_encode([SUBTITLES => 'second']);
    $manager->other = function () use (&$asked) { $asked[] = 'second'; return "1\n00:00:00,000 --> 00:00:02,000\nHallo"; };
    check('another app was chosen, and Nextcloud still remembers the first one: the new one gets it', ['text', ['first', 'second']], [$send(), $asked]);
    unset($config->values['ai.taskprocessing_provider_preferences']);

    $srt = "1\n00:00:00,000 --> 00:00:02,000\nBeep";
    foreach ([
        ['subtitles', $srt, ['works' => true]],
        ['nobody has said anything', '', ['works' => true]],
        ['no words, but the right form', "WEBVTT\n\n", ['works' => true]],
        ['a text without times', 'Thank you.', ['works' => false, 'problem' => 'times']],
        ['something else', '{"error":"secret"}', ['works' => false, 'problem' => 'times']],
    ] as [$name, $answer, $expected]) {
        $given = null;
        $manager->process = function ($user, $input) use ($answer, &$given) { $given = [$user, $input['format'], $input['input']->path]; return $answer; };
        check("test through Nextcloud: $name", $expected, $service->check('emma'));
        check('… and no sound is left', [[], true, 'emma', 'srt'], [$files->sounds, str_starts_with($given[2], 'appdata_abc/scribe/tests/check-'), $given[0], $given[1]]);
        try { $heard = count($service->transcribe($files->get('own.webm'), 'emma', 'de', false)); } catch (RuntimeException) { $heard = null; }
        check('… with a recording: silence is an answer, anything else an error', $expected['works'] ? (int)($answer === $srt) : null, $heard);
    }
    foreach ([['WEBVTT', 0], ["WEBVTT\n\n0:01.000 --> 0:03.000\nHallo.", null], ["WEBVTT\n\nNOTE error", null], [null, null]] as [$answer, $expected]) {
        $manager->process = fn () => $answer;
        try { $heard = count($service->transcribe($files->get('own.webm'), 'emma', 'de', false)); } catch (RuntimeException) { $heard = null; }
        check('subtitles that cannot be read are no silence: ' . json_encode($answer), $expected, $heard);
    }
    $manager->process = function () { throw new RuntimeException('the server said: secret'); };
    check('test through Nextcloud: an error, and nothing of what it says', ['works' => false, 'problem' => 'nextcloud'], $service->check('emma'));
    check('… no sound is left then either', [], $files->sounds);
    check('it is a WAV file of two seconds', ['RIFF', 'WAVE', 64044, 64036], [substr($files->seen[0], 0, 4), substr($files->seen[0], 8, 4), strlen($files->seen[0]), unpack('V', $files->seen[0], 4)[1]]);

    $config->values = ['speech_source' => 'server', 'speech_url' => 'https://s.example.org/v1', 'speech_model' => 'large'];
    $http->answer = fn ($options) => isset($options['multipart']) ? $reply(200, '{"segments":[]}') : $reply(404, '');
    check('own server for speech', ['works' => true], $service->check('emma'));
    // Only an answer with nothing in it is silence
    foreach ([
        ['nothing', '{"segments":[]}', 0],
        ['nothing, and says so', '{"text":" ","error":null,"segments":[{"start":0,"end":1,"text":" "}]}', 0],
        ['a text without segments', '{"text":"Guten Morgen","segments":[]}', null],
        ['a text, and segments without words', '{"text":"Guten Morgen","segments":[{"start":0,"end":1,"text":""}]}', null],
        ['an error', '{"error":"busy","segments":[]}', null],
    ] as [$name, $body, $expected]) {
        $http->answer = fn () => $reply(200, $body);
        $sound = new class implements File { public function fopen(string $mode) { return fopen('php://temp', $mode); } };
        try { $heard = count($service->transcribe($sound, 'emma', 'de', false)); } catch (RuntimeException $e) { $heard = str_contains($e->getMessage(), 'Morgen') ? 'told' : null; }
        check("own server, $name", $expected, $heard);
    }
    // An administrator switches it off, or chooses something else, while a recording waits. The address stays stored.
    $ask = function (bool $tellsVoices = false) use ($service): string { try { $service->transcribe(new class implements File { public function fopen(string $mode) { return fopen('php://temp', $mode); } }, 'emma', 'de', $tellsVoices); return 'text'; } catch (\Throwable $e) { return (new ReflectionClass($e))->getShortName(); } };
    $sent = 0;
    $http->answer = function () use (&$sent, $reply) { $sent++; return $reply(200, '{"segments":[]}'); };
    foreach (['off' => 'ServiceOffException', 'something unknown' => 'ServiceOffException', 'server' => 'text'] as $source => $expected) {
        $config->values['speech_source'] = $source;
        check("the service is “{$source}”: what becomes of the sound", [$expected, $expected === 'text' ? 1 : 0], [$ask(), $sent]);
    }
    check('there is no address any more', ['ServiceOffException', 1], (function () use ($config, $ask, &$sent) { $url = $config->values['speech_url']; $config->values['speech_url'] = ''; $result = [$ask(), $sent]; $config->values['speech_url'] = $url; return $result; })());
    // The first request has asked for the voices, and the server does not know that. In between it is switched off.
    $sent = 0;
    $http->answer = function () use (&$sent, $reply, $config) { $sent++; $config->values['speech_source'] = 'off'; return $reply(400, ''); };
    check('switched off between two requests: the second one is not sent', ['ServiceOffException', 1], [$ask(true), $sent]);
    // The same in a process that lives long: it only sees that if it reads the settings again
    $config->values['speech_source'] = 'server';
    [$config->isRunning, $config->stored, $sent] = [true, ['speech_source' => 'off'] + $config->values, 0];
    check('switched off since this process has begun: nothing is sent', ['ServiceOffException', 0, true], [$ask(), $sent, $service->isOff()]);
    $config->values = $config->stored = ['speech_source' => 'server'] + $config->stored;
    $http->answer = function () use (&$sent, $reply, $config) { $sent++; $config->stored['speech_source'] = 'off'; return $reply(400, ''); };
    check('… and between two requests', ['ServiceOffException', 1], [$ask(true), $sent]);
    $config->isRunning = false;
    $config->values['speech_source'] = 'server';
    $http->answer = fn ($options) => isset($options['multipart']) ? $reply(200, '{"text":"secret"}') : $reply(404, '');
    check('own server without times', ['works' => false, 'problem' => 'answer'], $service->check('emma'));
    $http->answer = fn ($options) => isset($options['multipart']) ? $reply(400, 'secret') : $reply(200, '{"data":[{"id":"small"}]}');
    check('own server that does not know the model', ['works' => false, 'problem' => 'model'], $service->check('emma'));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
