<?php
// Run with: php tests/php/reworkService.php    Whether the more accurate text takes the place of the transcript or becomes a second file
declare(strict_types=1);
namespace OCP { interface IConfig {} interface IL10N {} }
namespace OCP\L10N { interface IFactory {} }
namespace OCP\BackgroundJob { interface IJobList {} class QueuedJob {} }
namespace OCA\Scribe\Db { class RecordingMapper { public function update(): void {} public function delete(): void {}
    /** The table: only whoever finds the status as expected gets it */
    public ?string $status = null;
    public function claim(Recording $recording, string $from, string $to, int $now): bool { if (($this->status ?? $from) !== $from) return false; $this->status = $to; $recording->setStatus($to); $recording->setUpdated($now); return true; }
    public function find(): Recording { return new class extends Recording { public function getStatus(): string { return self::RECORDING; } }; } } }
namespace OCP\Lock { class LockedException extends \Exception {} }
namespace OCP\Notification { interface IManager {} }
namespace OCP\Files\Lock { interface ILock { const TYPE_APP = 1; } interface ILockManager {} class LockContext { public function __construct(public $node, public int $type, public string $owner) {} } }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Service {
    class SoundsService { public static array $copies = []; public function copy(int $from, int $to): void { self::$copies[] = [$from, $to]; } }
    class TextSessions { public function __construct(private bool $isOpen) {} public function isOpen(int $id, ?string $userId = null): bool { return $this->isOpen; } }
    class RecordingStorage {
        public string $text = '';
        public $meanwhile = null;
        public function join(): bool { return true; } public function result(): string { if ($this->meanwhile) ($this->meanwhile)(); return $this->text; } public function delete(): void {}
    }
}
namespace {
    use OCA\Scribe\Db\{Recording, RecordingMapper};
    use OCA\Scribe\Service\{RecordingStorage, ReworkService, TranscriptWriter};

    require __DIR__ . '/stubs/nextcloud.php';
    foreach (['Db/Recording', 'Service/TextLock', 'Service/SpokenTo', 'Service/TranscriptTopics', 'Service/TranscriptWriter', 'Service/ReworkService'] as $file) require REPO . "/lib/$file.php";

    class Folder {
        /** @var array<string, string> */
        public array $files = [];
        /** What happens right after something was written */
        public $afterwards = null;
        public function __construct(private string $first = 'a.md') {}
        public function getById(int $id): array { return [new Transcript($this, $this->first)]; }
        public function getFirstNodeById(int $id): Transcript { return new Transcript($this, $this->first); }
        public function getNonExistingName(string $name): string { return $name; }
        public function newFile(string $name, string $content): Transcript { $this->files[$name] = $content; return new Transcript($this, $name); }
    }
    class Transcript implements OCP\Files\File {
        public function __construct(private Folder $folder, private string $name) {}
        public function getId(): int { return str_contains($this->name, '(improved)') ? 8 : 7; } public function getName(): string { return $this->name; } public function getParent(): Folder { return $this->folder; }
        /** `between`: what somebody stores right after it was read to put the better text in, which is the second time */
        public function getContent(): string { $content = $this->folder->files[$this->name]; if (isset($GLOBALS['between']) && ++$GLOBALS['reads'] === 2) $this->folder->files[$this->name] = $GLOBALS['between']; return $content; }
        public function putContent(string $content): void { $this->folder->files[$this->name] = $content; if ($next = $this->folder->afterwards) { $this->folder->afterwards = null; $next(); } }
        public function isUpdateable(): bool { return true; }
    }

    $header = "# Besprechung\n\n*Scribe - 28.12.2026, 10:00:00*\n\n---\n\n";
    $task = "**Aufgaben**\n\n* [ ] Anna: Tische bestellen *(00:02:00)*\n";
    $improved = "**Person 1** *(00:00:01 - 00:00:09)*\n\nNeuer Text.";
    /** @return array<string, string> the files afterwards; $change is what somebody does while the server is working */
    $run = function (string $before, ?callable $change = null, ?callable $meanwhile = null, ?callable $afterwards = null, string $name = 'a.md') use (&$improved): array {
        $folder = new Folder($name);
        $folder->files = [$name => $before];
        $storage = new RecordingStorage();
        $storage->text = $improved;
        $rework = (new ReflectionClass(ReworkService::class))->newInstanceWithoutConstructor();
        foreach ([
            'mapper' => new RecordingMapper(), 'storage' => $storage, 'writer' => new TranscriptWriter(), 'sounds' => new OCA\Scribe\Service\SoundsService(),
            'logger' => new class implements Psr\Log\LoggerInterface { public function warning($m, array $c = []) {} public function debug($m, array $c = []) {} },
            'rootFolder' => new class($folder) implements OCP\Files\IRootFolder { public function __construct(private $folder) {} public function getUserFolder(string $user) { return $this->folder; } },
            'jobList' => new class implements OCP\BackgroundJob\IJobList { public function add(): void {} },
            'time' => new class implements OCP\AppFramework\Utility\ITimeFactory { public function getTime(): int { return 1; } },
            'config' => new class implements OCP\IConfig { public function getUserValue(): string { return 'de'; } },
            'l10nFactory' => new class implements OCP\L10N\IFactory { public function get(): object { return new class implements OCP\IL10N { public function t(string $text, array $values = []): string { return vsprintf($text, $values); } }; } },
        ] as $property => $value) (new ReflectionProperty(ReworkService::class, $property))->setValue($rework, $value);
        $recording = new Recording();
        $recording->setId(1);
        $recording->setUserId('emma');
        $rework->start($recording, new Transcript($folder, $name), 1, ['turns' => [], 'accounts' => [], 'live' => [], 'hasHeadings' => true, 'isEdited' => false, 'tail' => 0, 'language' => 'de', 'extension' => 'webm', 'isImport' => false]);
        if ($change) $folder->files[$name] = $change($folder->files[$name]);
        $recording->setStatus('ready');
        $recording->setUpdated(77);
        $storage->meanwhile = $meanwhile ? function () use ($storage, $meanwhile, $rework, $recording) { $storage->meanwhile = null; $meanwhile($rework, clone $recording); } : null;
        $stale = clone $recording; // as the other one has read it
        $folder->afterwards = $afterwards ? fn () => $afterwards($rework, $stale) : null;
        try {
            $rework->apply($recording, true, false);
        } catch (RuntimeException $e) {
            return [$e->getMessage(), $recording->getStatus(), $recording->getUpdated(), $folder->files[$name]];
        }
        return $folder->files;
    };

    $overview = "## Überblick\n\n$task";
    check('nothing was recognized live: the text goes below the overview', ['a.md' => "$header$overview\n$improved\n"], $run($header . $overview));
    check('an entry made while the server is working stays', ['a.md' => "$header$overview\n$improved\n"], $run($header, fn (string $text) => $text . $overview));
    foreach ([
        'a remark between two lists' => "## Überblick\n\n**Beschlüsse**\n\n* Wir nehmen Gruber *(00:01:00)*\n\nBitte noch prüfen!\n\n$task",
        'a heading above the overview' => "## Tagesordnung\n\n$overview",
        'text of their own' => "{$overview}\nMitgeschrieben: Der Saal ist frei.\n",
    ] as $name => $own) {
        $expected = ['a.md' => $header . $own, 'a (improved).md' => rtrim($header . $own) . "\n\n$improved\n"];
        check("$name: a second file, and nothing is missing in either", $expected, $run($header . $own));
        check('… also if it was written while the server was working', $expected, $run($header, fn () => $header . $own));
    }
    check('a second file belongs to the same sound', [[7, 8]], array_unique(OCA\Scribe\Service\SoundsService::$copies, SORT_REGULAR));
    OCA\Scribe\Service\SoundsService::$copies = [];
    check('recognized text is replaced as before', ['a.md' => "$header$overview\n$improved\n"], $run("$header$overview\n**Anna** *(00:00:01 - 00:00:02)*\n\nalt\n"));
    check('… and there is nothing new to assign', [], OCA\Scribe\Service\SoundsService::$copies);
    check('the browser could not write anything: at least the title stands there', ['a.md' => "# a\n\n---\n\n$improved\n"], $run(''));
    foreach (['Besprechung, 29. Dez. 2026, 9.00', 'Meeting, Dec 29, 2026, 2.30 PM'] as $title) {
        check("the time in \"$title\" is no extension", ["$title.md" => "# $title\n\n---\n\n$improved\n"], $run('', name: "$title.md"));
        $own = "{$header}Von Paul\n";
        check('… and stays in the name of a second file', ["$title.md" => $own, "$title (improved).md" => rtrim($own) . "\n\n$improved\n"], $run($own, name: "$title.md"));
    }
    check('browser and clean-up want to put it in at the same moment: one does, and there is no second file', ['a.md' => "$header$overview\n$improved\n"], $run($header . $overview, afterwards: fn ($rework, $recording) => $rework->apply($recording, true, false)));
    $edit = "$header$overview\nMitgeschrieben: Der Saal ist frei.\n";
    check('somebody stores something in the very moment the text is written: a second file, theirs stays', ['a.md' => $edit, 'a (improved).md' => "$header$overview\n$improved\n"],
        (function () use ($run, $header, $overview, $edit): array { [$GLOBALS['between'], $GLOBALS['reads']] = [$edit, 0]; try { return $run($header . $overview); } finally { unset($GLOBALS['between']); } })());
    check('it does not work: the next one can try again, and does not wait longer for that', ['locked', 'ready', 77, $header], $run($header, meanwhile: fn () => throw new RuntimeException('locked')));

    // Mentions in what was said
    $section = fn (string $text): string => "**Ben** *(00:00:01 - 00:00:02)*\n\n$text";
    [$before, $made] = [$section("@[Anna](mention://user/anna), kannst du das? Danke, @[Clara](mention://user/clara).\n"), $improved];
    $improved = $section('@[Anna](mention://user/anna), kannst du das bitte?');
    check('mentions are no edit', ['a.md' => "$header$improved\n"], $run($header . $before));
    check('somebody has taken one away: no second file, and it does not come back', ['a.md' => "$header" . $section('Anna, kannst du das bitte?') . "\n"], $run($header . $before, fn (string $text) => str_replace('@[Clara](mention://user/clara)', 'Clara', $text)));
    $typed = fn (string $text) => str_replace('das?', 'das? @[Clara Huber](mention://user/clara)', $text);
    check('somebody has made one: a second file', 2, count($run($header . $before, $typed)));
    $improved = $made;

    // Headings people put between the sections. Since 1.5.0 the storage holds the segments, and the text is made at the end
    $talk = fn (string ...$lines): string => $header . implode("\n\n", $lines) . "\n";
    [$anna, $ben] = ["**Anna** *(00:00:00 - 00:00:04)*\n\nDamit ist das Budget beschlossen", "**Ben** *(00:00:05 - 00:00:09)*\n\nKommen wir zum Sommerfest"];
    $improved = json_encode([['start' => 0.2, 'end' => 4.1, 'text' => 'Damit ist das Budget beschlossen.', 'name' => 'Anna'], ['start' => 5.3, 'end' => 9.9, 'text' => 'Kommen wir zum Sommerfest.', 'name' => 'Ben']]);
    [$plain, $divided] = [$talk($anna, $ben), $talk($anna, '#### Fest', $ben)];
    $better = fn (string ...$between): array => ['a.md' => $talk("$anna.", ...[...$between, "$ben."])];
    check('without a heading as before', $better(), $run($plain));
    check('a heading is no edit, and finds its place', $better('#### Fest'), $run($divided));
    check('written while the server is working', $better('#### Fest'), $run($plain, fn () => $divided));
    check('renamed meanwhile, with another one above it', $better('### Allerlei', '#### Sommerfest'), $run($divided, fn (string $text) => str_replace('#### Fest', "### Allerlei\n\n#### Sommerfest", $text)));
    check('removed meanwhile: it does not come back', $better(), $run($divided, fn () => $plain));
    check('moved to the end meanwhile', ['a.md' => $talk("$anna.", "$ben.", '#### Fest')], $run($divided, fn () => $talk($anna, $ben, '#### Fest')));
    $inside = str_replace('Damit ist das Budget', "Damit ist\n\n#### Fest\n\ndas Budget", $plain);
    check('put into the middle of a sentence meanwhile: no edit either, and the sentence stays in one piece', 1, count($run($plain, fn () => $inside)));
    check('… and taken out of it', 1, count($run($inside, fn () => str_replace("\n\n#### Fest\n\ndas", "\n\ndas", $inside))));
    check('a corrected word is still an edit: the transcript stays, and the second file has the heading as well', ['a.md' => $edited = str_replace('Budget', 'Bugdet', $divided), 'a (improved).md' => $better('#### Fest')['a.md']], $run($divided, fn () => $edited));
    check('a remark below a heading as well', 2, count($run($divided, fn (string $text) => str_replace("#### Fest\n", "#### Fest\n\nBitte prüfen!\n", $text))));
    check('a paragraph divided without a heading as well, as before', 2, count($run($plain, fn (string $text) => str_replace('Damit ist', "Damit ist\n\n", $text))));
    $improved = $talked = "$anna.\n\n$ben.";
    check('a text from before the update has no place for it: a second file, and nothing is lost', ['a.md' => $divided, 'a (improved).md' => $header . $talked . "\n"], $run($divided));
    $improved = $made;

    // The clean-up, without a browser: Text may have locked the file after its page was closed
    $close = function (string|null $lockedBy, bool $isOpen, int $waited) use ($header, $improved): array {
        $folder = new class extends Folder { public ?string $lockedBy = null; public function getFirstNodeById(int $id): Transcript { return new class($this, 'a.md') extends Transcript {
            public function __construct(private $own, string $name) { parent::__construct($own, $name); }
            public function putContent(string $content): void { if ($this->own->lockedBy !== null) throw new OCP\Lock\LockedException('locked'); parent::putContent($content); }
        }; } };
        $folder->files = ['a.md' => $header];
        $folder->lockedBy = $lockedBy;
        $lock = new class($folder) implements OCP\Files\Lock\ILock { public function __construct(private $folder) {} public function getType(): int { return 1; } public function getOwner(): string { return $this->folder->lockedBy; } };
        $locks = new class($folder, $lock) implements OCP\Files\Lock\ILockManager { public function __construct(private $folder, private $lock) {} public function isLockProviderAvailable(): bool { return true; } public function getLocks(int $id): array { return $this->folder->lockedBy === null ? [] : [$this->lock]; } public function unlock($context): void { $this->folder->lockedBy = null; } };
        $sessions = new OCA\Scribe\Service\TextSessions($isOpen);
        $log = new class implements Psr\Log\LoggerInterface { public function warning($m, array $c = []) {} public function debug($m, array $c = []) {} };
        $storage = new RecordingStorage();
        $storage->text = $improved;
        $mapper = new RecordingMapper();
        $rework = (new ReflectionClass(ReworkService::class))->newInstanceWithoutConstructor();
        foreach ([
            'mapper' => $mapper, 'storage' => $storage, 'writer' => new TranscriptWriter(), 'sounds' => new OCA\Scribe\Service\SoundsService(), 'sessions' => $sessions, 'logger' => $log, 'lock' => new OCA\Scribe\Service\TextLock($locks, $sessions, $log),
            'rootFolder' => new class($folder) implements OCP\Files\IRootFolder { public function __construct(private $folder) {} public function getUserFolder(string $user) { return $this->folder; } },
            'jobList' => new class implements OCP\BackgroundJob\IJobList { public function add(): void {} },
            'time' => new class implements OCP\AppFramework\Utility\ITimeFactory { public function getTime(): int { return 10_000; } public function getDateTime(): DateTime { return new DateTime(); } },
            'config' => new class implements OCP\IConfig { public function getUserValue(): string { return 'de'; } },
            'l10nFactory' => new class implements OCP\L10N\IFactory { public function get(): object { return new class implements OCP\IL10N { public function t(string $text, array $values = []): string { return vsprintf($text, $values); } }; } },
            'notifications' => new class implements OCP\Notification\IManager { public int $sent = 0; public function createNotification() { return new class { public function __call($name, $args) { return $this; } }; } public function notify($n): void { $this->sent++; } },
        ] as $name => $value) (new ReflectionProperty(ReworkService::class, $name))->setValue($rework, $value);
        $recording = new Recording();
        $recording->setId(1);
        $recording->setUserId('emma');
        $rework->start($recording, new Transcript($folder, 'a.md'), 1, ['turns' => [], 'accounts' => [], 'live' => [], 'hasHeadings' => true, 'isEdited' => false, 'tail' => 0, 'language' => 'de', 'extension' => 'webm', 'isImport' => true]);
        $recording->setStatus('ready');
        $recording->setUpdated(10_000 - $waited);
        (new ReflectionMethod($rework, 'applyWhenClosed'))->invoke($rework, $recording);
        return [$folder->files, $folder->lockedBy, (new ReflectionProperty($rework, 'notifications'))->getValue($rework)->sent];
    };
    $done = ['a.md' => "$header$improved\n"];
    $second = ['a.md' => $header, 'a (improved).md' => "$header$improved\n"];
    check('closed and not locked', [$done, null, 1], $close(null, false, 60));
    check('Text has left its lock: it goes, and the text is stored', [$done, null, 1], $close('text', false, 60));
    check('somebody has it open: nothing is unlocked or written', [['a.md' => $header], 'text', 0], $close('text', true, 60));
    check('… after an hour it is a second file, and the open one stays as it is', [$second, 'text', 1], $close('text', true, 4000));
    check('another app has locked it: it waits', [['a.md' => $header], 'richdocuments', 0], $close('richdocuments', false, 60));
    check('… after an hour it is a second file, and somebody is told', [$second, 'richdocuments', 1], $close('richdocuments', false, 4000));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
