<?php
// Run with: php tests/php/recordingBegin.php    The same beginning takes one place, however often its answer gets lost
declare(strict_types=1);
namespace OCP { interface IRequest {} }
namespace OCP\DB { class Types { const BIGINT = 'bigint'; const INTEGER = 'integer'; } }
namespace OCP\AppFramework { class Controller { public function __construct(string $app, \OCP\IRequest $request) {} } }
namespace OCP\AppFramework\Http { class JSONResponse { public function __construct(public ?array $data, public int $status = 200) {} } }
namespace OCP\AppFramework\Http\Attribute { #[\Attribute] class NoAdminRequired {} }
namespace OCP\AppFramework\Db { class Entity { public $id = null; protected function addType(string $f, string $t): void {} public function __call(string $m, array $a): mixed { $f = lcfirst(substr($m, 3)); if (str_starts_with($m, 'get')) return $this->$f; $this->$f = $a[0]; return null; } } }
namespace OCP\AppFramework\Utility { interface ITimeFactory {} }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Db { class RecordingMapper { public array $rows = []; public function insert($r) { $r->id = count($this->rows) + 1; return $this->rows[] = $r; } public function find(int $id) { return $this->rows[$id - 1]; } public function update($r): void {} public function findByUser(string $user): array { return array_values(array_filter($this->rows, fn ($r) => $r->getUserId() === $user)); } } }
namespace OCA\Scribe\Service { class SpeechService { public function isReady(): bool { return true; } } class ConfigService { public string $mode = 'auto'; public function getUserTranscriptionMode(string $user): string { return $this->mode; } } class RecordingStorage { public function addChunk(int $id, int $number, string $data): void {} } }
namespace {
    foreach (['Db/Recording', 'Service/ReworkService', 'Controller/RecordingController'] as $file) require __DIR__ . "/../../lib/$file.php";
    $make = function (string $class, array $values): object { $own = (new ReflectionClass($class))->newInstanceWithoutConstructor(); foreach ($values as $name => $value) (new ReflectionProperty($class, $name))->setValue($own, $value); return $own; };
    $mapper = new OCA\Scribe\Db\RecordingMapper();
    $rework = $make(OCA\Scribe\Service\ReworkService::class, ['mapper' => $mapper, 'settings' => $settings = new OCA\Scribe\Service\ConfigService(), 'storage' => new OCA\Scribe\Service\RecordingStorage(), 'time' => new class implements OCP\AppFramework\Utility\ITimeFactory { public function getTime(): int { return 1000; } }]);
    $begin = fn (string $key, string $user = 'anna') => $make(OCA\Scribe\Controller\RecordingController::class, ['mapper' => $mapper, 'rework' => $rework, 'speech' => new OCA\Scribe\Service\SpeechService(), 'userId' => $user])->create($key);
    $failed = 0;
    $check = function (string $what, $expected, $actual) use (&$failed) { $ok = $expected === $actual; echo $ok ? 'ok   ' : 'FAIL ', $what, $ok ? '' : ': ' . json_encode($actual), "\n"; $failed += $ok ? 0 : 1; };

    $one = 'k3j2h1g4f5d6s7a8';
    $check('fifty tries of one recording take one place', [1, 1], [count(array_unique(array_map(fn () => $begin($one)->data['id'], range(1, 50)))), count($mapper->rows)]);
    $check('another recording gets its own', 2, $begin('another-recording-0001')->data['id']);
    $check('somebody else with the same key as well', 3, $begin($one, 'ben')->data['id']);
    $mapper->rows[0]->setDetails(json_encode(['bytes' => 9]));
    $check('once it has sound, nobody begins it again', 4, $begin($one)->data['id']);
    $mapper->rows[1]->setStatus('waiting');
    $check('nor once it is finished', 5, $begin('another-recording-0001')->data['id']);
    $check('a page from before the update has no key: each one is its own', [6, 7], [$begin('')->data['id'], $begin('')->data['id']]);
    $check('a key that is none', [8, 9], [$begin('x')->data['id'], $begin('x')->data['id']]);
    for ($i = 0; $i < 30; $i++) $last = $begin("many-recordings-$i-0000");
    $check('the limit still holds', 429, $last->status);
    $check('… and also there, whoever has a place already keeps it', 201, $begin('many-recordings-0-0000')->status);

    // The server knows "Only on this device" also if the page was opened before that and does not
    $mapper->rows = [];
    $said = fn (int $id): bool => $mapper->rows[$id - 1]->getDetails() !== null && ($mapper->rows[$id - 1]->readDetails()['isOffline'] ?? false);
    $settings->mode = 'offline';
    $check('chosen before the recording: it is remembered, with a key and without', [true, true], [$said($begin('an-offline-recording-1')->data['id']), $said($begin('')->data['id'])]);
    $check('the same beginning is found all the same', 1, $begin('an-offline-recording-1')->data['id']);
    $rework->addSound($mapper->rows[0], 0, 'sound', 1000);
    $settings->mode = 'auto';
    $check('… and still after the first piece, whatever is chosen by then', true, $said(1));
    $check('not chosen', false, $said($begin('another-recording-0002')->data['id']));
    $settings->mode = 'offline';
    $later = $make(OCA\Scribe\Controller\RecordingController::class, ['mapper' => $mapper, 'rework' => $rework, 'speech' => new OCA\Scribe\Service\SpeechService(), 'userId' => 'anna'])->create('a-kept-recording-0001', true);
    $check('a recording that is brought later was begun before that', false, $said($later->data['id']));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
