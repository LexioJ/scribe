<?php
// Run with: php tests/php/modelFiles.php    A request for a file that does not exist is no fault of the server
declare(strict_types=1);
namespace OCP { interface IRequest {} interface IURLGenerator {} interface IUserSession {} }
namespace OCP\AppFramework { class Controller { public function __construct(string $app, protected $request) {} } }
namespace OCP\AppFramework\Http { class Response { public int $status = 200; public function addHeader(string $name, string $value): void {} public function getStatus(): int { return $this->status; } } class DataResponse extends Response { public function __construct(public array $data = [], public int $status = 200) {} } }
namespace OCP\AppFramework\Http\Attribute { #[\Attribute] class NoAdminRequired {} #[\Attribute] class NoCSRFRequired {} }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Service { class ModelService { public function serveModelFile(string $id, string $file) { if ($file !== 'config.json') throw new \InvalidArgumentException('Invalid file'); return new \OCP\AppFramework\Http\Response(); } } }
namespace {
    require __DIR__ . '/stubs/nextcloud.php';
    require REPO . '/lib/Controller/ModelController.php';

    $log = new class implements Psr\Log\LoggerInterface { public function warning($m, array $c = []) {} public function debug($m, array $c = []) {} public function error($m, array $c = []) {} };
    $ask = function (mixed $id, mixed $file) use ($log): int {
        $request = new class(['id' => $id, 'filename' => $file]) implements OCP\IRequest { public function __construct(private array $values) {} public function getParam(string $name): mixed { return $this->values[$name]; } };
        $urls = new class implements OCP\IURLGenerator { public function getAbsoluteURL(string $path): string { return $path; } };
        return (new OCA\Scribe\Controller\ModelController($request, new OCA\Scribe\Service\ModelService(), new class implements OCP\IUserSession {}, $urls, $log))->serveFile()->getStatus();
    };
    check('a file of the model', 200, $ask('Xenova/whisper-base', 'config.json'));
    foreach (['nothing at all' => [null, null], 'no file' => ['Xenova/whisper-base', null], 'a list' => [['a'], ['b']], 'another folder' => ['Xenova/whisper-base', '../config.php'], 'an unknown file' => ['Xenova/whisper-base', 'other.bin']] as $name => $wrong) {
        check("$name: 400", 400, $ask(...$wrong));
    }
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
