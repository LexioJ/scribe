<?php
// Run with: php tests/php/noVoice.php    A recording in which nobody has spoken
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
    class ConfigService { public function getUserTranscriptionMode(string $user): string { return 'auto'; } public function refresh(string $user): void {} public function getAllWords(string $user): array { return []; } }
    class WordList { public function hint(array $words): string { return ''; } public function correct(string $text, array $words): string { return $text; } }
    class SpeechService { public $answer; public function transcribe(): array { return ($this->answer)(); } }
    class RecordingStorage { public int $deleted = 0; public function audio(int $id): object { return new class implements \OCP\Files\File {}; } public function delete(int $id): void { $this->deleted++; } }
}
namespace {
    use OCA\Scribe\Db\{Recording, RecordingMapper};
    use OCA\Scribe\Service\{ConfigService, RecordingStorage, ReworkService, SpeechService, TranscriptWriter, WordList};

    require __DIR__ . '/stubs/nextcloud.php';
    foreach (['Db/Recording', 'BackgroundJob/ReworkRecording', 'Service/SpokenTo', 'Service/TranscriptWriter', 'Service/ReworkService'] as $file) require REPO . "/lib/$file.php";

    /** @return array{string, int, bool, list<string>, int, int} status, new tries, whether it says why, what the user is told, sound deleted, lines in the log */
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
        return [$recording->getStatus(), count($jobs), $recording->readDetails()['hasNoVoice'] ?? false, $told, $storage->deleted, count($lines)];
    };
    $sentence = fn (float $start, string $text): array => ['start' => $start, 'end' => $start + 1, 'text' => $text, 'speaker' => null];
    [$waits, $ends] = [['waiting', 1, true, [], 0, 0], ['failed', 0, true, ['no_voice'], 1, 0]];
    $endsWithout = ['failed', 0, true, ['no_voice_import'], 1, 0]; // there is no text that could be unchanged
    $silent = ['live' => []];
    // As the first try has left it
    $again = fn (int $n): array => $n > 0 ? ['hasNoVoice' => true] : [];
    // In case of doubt the sound stays: with “Keep: text” there is no other copy of it
    check('somebody was heard while recording: three tries, and the page knows why', [$waits, $waits, $ends], array_map(fn (int $n): array => $run(fn () => [], attempts: $n), [0, 1, 2]));
    check('… only signs are no words: one more try is enough', [$waits, $endsWithout], array_map(fn (int $n): array => $run(fn () => [], ['live' => [['start' => 1, 'end' => 2, 'text' => ' … ']]] + $again($n), attempts: $n), [0, 1]));
    check('nothing was heard while recording either: one more try', [$waits, $endsWithout], array_map(fn (int $n): array => $run(fn () => [], $silent + $again($n), attempts: $n), [0, 1]));
    check('… also if the server has only made up something behind the end', [$waits, $endsWithout], array_map(fn (int $n): array => $run(fn () => [$sentence(60, 'Vielen Dank.')], $silent + $again($n), attempts: $n), [0, 1]));
    check('an error first, and then silence: only the next empty answer decides', [$waits, $endsWithout], [$run(fn () => [], $silent, attempts: 1), $run(fn () => [], $silent + $again(1), attempts: 2)]);
    check('silence first, and then an error: that is what the page says', ['failed', 0, false, ['improvement_failed'], 1, 1], $run(fn () => throw new RuntimeException('busy'), ['hasNoVoice' => true], attempts: 2));
    check('a recording from elsewhere: at once, its file is still there', ['failed', 0, true, ['no_voice_import'], 1, 0], $run(fn () => [], ['isImport' => true, 'duration' => null, 'live' => []]));
    check('cancelled meanwhile: nobody is told anything', [0, [], 1], array_values(array_intersect_key($run(fn () => [], isCancelled: true), [1 => 0, 3 => 0, 4 => 0])));
    check('a server that is broken is asked again, as before', ['waiting', 1, false, [], 0, 1], $run(fn () => throw new RuntimeException('The speech server could not be reached')));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
