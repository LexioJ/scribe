<?php
// Run with: php tests/php/recordingController.php    How long the recording is: the page says by that how long the better text may take
declare(strict_types=1);
namespace OCP { interface IRequest {} }
namespace OCP\AppFramework { class Controller { public function __construct(string $app, \OCP\IRequest $request) {} } }
namespace OCP\AppFramework\Http { class JSONResponse { public function __construct(public ?array $data, public int $status = 200) {} } }
namespace OCP\AppFramework\Http\Attribute { #[\Attribute] class NoAdminRequired {} }
namespace OCA\Scribe\Db {
    class Recording {
        const RECORDING = 'recording'; public array $details = [];
        public function getId(): int { return 3; } public function getStatus(): string { return 'recording'; } public function readDetails(): array { return $this->details; }
    }
    class RecordingMapper {
        public ?Recording $recording = null;
        public function findByFile(int $id, string $user): ?Recording { return $id === 7 ? $this->recording : null; }
        public function __call(string $name, array $values): ?Recording { return $this->recording; }
    }
}
namespace OCA\Scribe\Service {
    class ReworkService { public function start(\OCA\Scribe\Db\Recording $recording, object $file, int $chunks, array $details): bool { $recording->details = $details; return true; } public bool $isSentAnyway = false; public function hasLiveText(): bool { return true; } public function isSentAnyway(): bool { return $this->isSentAnyway; } }
}
namespace {
    require __DIR__ . '/stubs/nextcloud.php';
    require REPO . '/lib/Controller/RecordingController.php';
    use OCA\Scribe\Controller\RecordingController;

    $file = new class implements OCP\Files\File { public function getMimeType(): string { return 'text/markdown'; } public function getSize(): int { return 9; } };
    $files = new class($file) implements OCP\Files\IRootFolder {
        public function __construct(private $file) {}
        public function getUserFolder(string $user) { return $this; }
        public function getFirstNodeById(int $id): object { return $this->file; }
    };
    $mapper = new OCA\Scribe\Db\RecordingMapper();
    $mapper->recording = new OCA\Scribe\Db\Recording();
    $controller = (new ReflectionClass(RecordingController::class))->newInstanceWithoutConstructor();
    foreach (['mapper' => $mapper, 'rework' => new OCA\Scribe\Service\ReworkService(), 'rootFolder' => $files, 'userId' => 'emma'] as $name => $value) {
        (new ReflectionProperty(RecordingController::class, $name))->setValue($controller, $value);
    }
    $seconds = fn () => $controller->status(7)->data['seconds'];

    check('no work on it', null, $controller->status(8)->data);
    check('begun before the update: nobody knows', null, $seconds());
    $controller->finish(3, 7, 750, [], [], true, false, 'de');
    check('two hours and five minutes, in pieces of ten seconds', 7500, $seconds());
    $controller->finish(3, 7, 4, [], [], true, false, 'de', source: 'Sitzung.mp3');
    check('the pieces of an import say nothing about its length', null, $seconds());
    $duration = function (int $chunks, ?float $seconds, ?string $source = null) use ($controller, $mapper): ?float {
        $controller->finish(3, 7, $chunks, [], [], true, false, 'de', source: $source, duration: $seconds);
        return $mapper->recording->details['duration'];
    };
    check('the length of the sound, as the browser has measured it', 104.5, $duration(11, 104.5));
    check('… not if it does not fit what has arrived: text would be lost', null, $duration(11, 60.0));
    check('… a page from before an update does not say it', null, $duration(11, null));
    check('… nobody knows it of a file from elsewhere', null, $duration(4, 104.5, 'Sitzung.mp3'));
    check('a voice was heard, as far as anybody knows', false, $controller->status(7)->data['hasNoVoice']);
    $mapper->recording->details['hasNoVoice'] = true;
    check('nobody could be heard: the page gets to know it', true, $controller->status(7)->data['hasNoVoice']);
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
