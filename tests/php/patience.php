<?php
// Run with: php tests/php/patience.php    How often the server tries, before it deletes the sound
declare(strict_types=1);
namespace OCP { interface IConfig {} interface IL10N {} }
namespace OCP\L10N { interface IFactory {} }
namespace OCP\BackgroundJob { interface IJobList {} class QueuedJob {} }
namespace OCP\Notification { interface IManager {} }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Db {
    class RecordingMapper {
        public ?Recording $row = null;
        public function claim(Recording $recording, string $from, string $to, int $now): bool { $recording->setStatus($to); $this->row = $recording; return true; }
        public function find(int $id): Recording { return $this->row ?? throw new \OCP\AppFramework\Db\DoesNotExistException(); }
        public function update(Recording $recording): void {}
    }
}
namespace OCA\Scribe\Service {
    class ConfigService { public function getAllWords(string $user): array { return []; } }
    class WordList { public function hint(array $words): string { return ''; } public function correct(string $text, array $words): string { return $text; } }
    class SpeechService { public $answer; public function transcribe(): array { return ($this->answer)(); } }
    class RecordingStorage { public int $deleted = 0; public function audio(int $id): object { return new class implements \OCP\Files\File {}; } public function delete(int $id): void { $this->deleted++; } }
}
namespace {
    use OCA\Scribe\Db\{Recording, RecordingMapper};
    use OCA\Scribe\Service\{ConfigService, RecordingStorage, ReworkService, SpeechService, TranscriptWriter, WordList};

    require __DIR__ . '/stubs/nextcloud.php';
    foreach (['Db/Recording', 'BackgroundJob/ReworkRecording', 'Service/TranscriptWriter', 'Service/ReworkService'] as $file) require REPO . "/lib/$file.php";

    /** @return array{string, int, null, list<string>, int, int, int} status, new tries, -, what the user is told, sound deleted, lines in the log, seconds until the next try */
    $run = function (callable $answer, array $details = [], bool $isCancelled = false, int $attempts = 0): array {
        $told = $jobs = $lines = [];
        [$mapper, $storage, $speech] = [new RecordingMapper(), new RecordingStorage(), new SpeechService()];
        $speech->answer = function () use ($answer, $mapper, $isCancelled) { if ($isCancelled) $mapper->row = null; return $answer(); };
        $rework = (new ReflectionClass(ReworkService::class))->newInstanceWithoutConstructor();
        foreach ([
            'mapper' => $mapper, 'storage' => $storage, 'speech' => $speech, 'writer' => new TranscriptWriter(), 'settings' => new ConfigService(), 'wordList' => new WordList(),
            'rootFolder' => new class implements OCP\Files\IRootFolder { public function getUserFolder(string $user) { return new class { public function getFirstNodeById(int $id) { return new class implements OCP\Files\File { public function getId(): int { return 7; } public function getName(): string { return 'Probe.md'; } }; } }; } },
            'jobList' => new class($jobs) implements OCP\BackgroundJob\IJobList { public function __construct(private array &$jobs) {} public function scheduleAfter(string $class, int $at, array $argument): void { $this->jobs[] = $at; } },
            'time' => new class implements OCP\AppFramework\Utility\ITimeFactory { public function getTime(): int { return 1000; } public function getDateTime(): DateTime { return new DateTime(); } },
            'logger' => new class($lines) implements Psr\Log\LoggerInterface { public function __construct(private array &$lines) {} public function warning($m, array $c = []) { $this->lines[] = $m; } public function debug($m, array $c = []) {} },
            'notifications' => new class($told) implements OCP\Notification\IManager { public function __construct(private array &$told) {} public function createNotification() { return new class { public string $subject = ''; public function setSubject(string $s): self { $this->subject = $s; return $this; } public function __call($name, $args) { return $this; } }; } public function notify($n): void { $this->told[] = $n->subject; } },
        ] as $name => $value) (new ReflectionProperty(ReworkService::class, $name))->setValue($rework, $value);
        $recording = new Recording();
        $recording->setId(1);
        $recording->setUserId('emma');
        $recording->setFileId(7);
        $recording->setAttempts($attempts);
        $recording->setDetails(json_encode($details + ['turns' => [], 'live' => [['start' => 1, 'end' => 4, 'text' => 'Das steht im Live-Text und bleibt.']], 'language' => 'de', 'hasHeadings' => true, 'isEdited' => false, 'duration' => 42.2]));
        $rework->run($recording);
        return [$recording->getStatus(), count($jobs), null, $told, $storage->deleted, count($lines), ($jobs[0] ?? 1000) - 1000];
    };
    $sentence = fn (float $start, string $text): array => ['start' => $start, 'end' => $start + 1, 'text' => $text, 'speaker' => null];
    $broken = fn () => throw new RuntimeException('The speech server could not be reached');
    $tries = function (callable $answer, array $details) use ($run): array { for ($n = 0; ($result = $run($answer, $details, attempts: $n))[0] === 'waiting'; $n++) $times[] = $result[6]; return [$n + 1, $result[3], $times]; };
    // With “Keep: text” this sound is all there is, and the machine of a speech server that is gone often does this work as well
    [$count, $told, $times] = $tries($broken, ['live' => []]);
    check('nothing was recognized while recording: it tries for a day, and then somebody is told', [true, ['transcription_failed'], true], [array_sum($times) > 23 * 3600 && array_sum($times) < 26 * 3600, $told, max($times) === 3600]);
    check('… signs are no words', $count, $tries($broken, ['live' => [['start' => 1, 'end' => 2, 'text' => ' … ']]])[0]);
    check('there is live text: three tries, as before', [3, ['improvement_failed'], [300, 600]], $tries($broken, []));
    check('a recording from elsewhere: its file is still there', 3, $tries($broken, ['live' => [], 'isImport' => true])[0]);
    check('nobody has spoken: the same sound gives the same answer, so nobody waits for a day', 3, $tries(fn () => [], ['live' => []])[0]);
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
