<?php
// Run with: php tests/php/modelFiles.php    A request for a file that does not exist is no fault of the server
declare(strict_types=1);
namespace OCP { interface IRequest {} interface IURLGenerator {} interface IUserSession {} }
namespace OCP\AppFramework { class Controller { public function __construct(string $app, protected $request) {} } }
namespace OCP\AppFramework\Http { class Response { public int $status = 200; public function addHeader(string $name, string $value): void {} public function getStatus(): int { return $this->status; } } class DataResponse extends Response { public function __construct(public array $data = [], public int $status = 200) {} } }
namespace OCP\AppFramework\Http\Attribute { #[\Attribute] class NoAdminRequired {} #[\Attribute] class NoCSRFRequired {} }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Service { class ModelService { public function serveModelFile(string $id, string $file) { if ($file !== 'config.json') throw new \InvalidArgumentException('Invalid file'); return new \OCP\AppFramework\Http\Response(); } public ?\Exception $problem = null; public function downloadModel(string $id, ?callable $p = null): void { if ($this->problem) throw $this->problem; } } }
namespace {
    require __DIR__ . '/stubs/nextcloud.php';
    require REPO . '/lib/Service/ModelProblem.php';
    require REPO . '/lib/Controller/ModelController.php';

    $log = new class implements Psr\Log\LoggerInterface { public function warning($m, array $c = []) {} public function debug($m, array $c = []) {} public function info($m, array $c = []) {} public function error($m, array $c = []) {} };
    $ask = function (mixed $id, mixed $file) use ($log): int {
        $request = new class(['id' => $id, 'filename' => $file]) implements OCP\IRequest { public function __construct(private array $values) {} public function getParam(string $name): mixed { return $this->values[$name]; } };
        $urls = new class implements OCP\IURLGenerator { public function getAbsoluteURL(string $path): string { return $path; } };
        return (new OCA\Scribe\Controller\ModelController($request, new OCA\Scribe\Service\ModelService(), new class implements OCP\IUserSession {}, $urls, $log))->serveFile()->getStatus();
    };
    check('a file of the model', 200, $ask('Xenova/whisper-base', 'config.json'));
    foreach (['nothing at all' => [null, null], 'no file' => ['Xenova/whisper-base', null], 'a list' => [['a'], ['b']], 'another folder' => ['Xenova/whisper-base', '../config.php'], 'an unknown file' => ['Xenova/whisper-base', 'other.bin']] as $name => $wrong) {
        check("$name: 400", 400, $ask(...$wrong));
    }
    $load = function (?Exception $problem) use ($log): array {
        $request = new class implements OCP\IRequest { public function getParam(string $name): mixed { return 'Xenova/whisper-base'; } };
        $user = new class implements OCP\IUserSession { public function isLoggedIn(): bool { return true; } };
        $service = new OCA\Scribe\Service\ModelService(); $service->problem = $problem;
        $answer = (new OCA\Scribe\Controller\ModelController($request, $service, $user, new class implements OCP\IURLGenerator {}, $log))->download();
        return [$answer->status, $answer->data['reason'] ?? null, $answer->data['needed'] ?? null, $answer->data['free'] ?? null];
    };
    check('loaded', [200, null, null, null], $load(null));
    check('no space: the page gets to know how much', [507, 'space', 254, 100], $load(new OCA\Scribe\Service\ModelProblem('space', 'x', 254, 100)));
    check('somebody is loading already', [409, 'loading', null, null], $load(new OCA\Scribe\Service\ModelProblem('loading', 'x')));
    check('it could not be stored', [500, 'storage', null, null], $load(new OCA\Scribe\Service\ModelProblem('storage', 'x')));
    check('anything else', [500, null, null, null], $load(new RuntimeException('x')));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
