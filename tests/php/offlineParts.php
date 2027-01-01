<?php
// Run with: php tests/php/offlineParts.php    What browsers keep of Scribe, and the worker they get
declare(strict_types=1);
namespace OCP { interface IRequest {} }
namespace OCP\AppFramework { class Controller { public function __construct(string $app, \OCP\IRequest $request) {} } }
namespace OCP\AppFramework\Http {
    class ContentSecurityPolicy { public array $connect = []; public function addAllowedConnectDomain(string $domain): void { $this->connect[] = $domain; } }
    class DataDisplayResponse { public ?ContentSecurityPolicy $csp = null; public function __construct(public string $data = '', public int $status = 200, public array $headers = []) {} public function setContentSecurityPolicy($csp): static { $this->csp = $csp; return $this; } }
}
namespace OCP\AppFramework\Http\Attribute { #[\Attribute] class NoCSRFRequired {} #[\Attribute] class PublicPage {} }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Service { class ConfigService { public bool $is = true; public function getStartsOffline(): bool { return $this->is; } } }
namespace {
    require __DIR__ . '/../../lib/Service/OfflineParts.php';
    require __DIR__ . '/../../lib/Controller/WorkerController.php';
    $failed = 0;
    $check = function (string $what, $expected, $actual) use (&$failed) {
        $ok = $expected === $actual;
        echo $ok ? 'ok   ' : 'FAIL ', $what, $ok ? '' : ': ' . json_encode($actual), "\n";
        $failed += $ok ? 0 : 1;
    };
    $root = sys_get_temp_dir() . '/' . uniqid('scribe-parts-') . '/';
    mkdir($root . 'js', recursive: true); mkdir($root . 'css');
    $files = ['js/scribe-main.mjs', 'js/scribe-main.mjs.map', 'js/words-DvkW3QgT.js', 'js/words-DvkW3QgT.js.license', 'js/scribe-talk.mjs', 'js/scribe-talk-first.mjs', 'js/TalkApp-XHc5fnZX.js', 'js/scribe-adminSettings.mjs', 'js/scribe-better.worker.mjs',
        'js/transformers-4-DYTOBdI4.js', 'js/transformers-D5GUxdsQ.js', 'js/scribe-transcription.worker.mjs', 'js/ort-wasm-simd-threaded.jsep.wasm', 'js/ort-wasm-simd-threaded.jspi.wasm', 'js/scribe-offline.js', 'css/scribe-main.css', 'css/scribe-talk.css', 'css/scribe-window.css'];
    foreach ($files as $file) file_put_contents($root . $file, '');
    $list = (new OCA\Scribe\Service\OfflineParts($root))->list();
    $check('what every recording needs', ['js/scribe-main.mjs', 'js/words-DvkW3QgT.js', 'css/scribe-main.css', 'css/scribe-window.css'], $list['all']);
    $check('Whisper apart, it has 21 MB', ['js/ort-wasm-simd-threaded.jsep.wasm', 'js/scribe-transcription.worker.mjs', 'js/transformers-D5GUxdsQ.js'], $list['whisper']);
    $check('nothing built, no error', ['all' => [], 'whisper' => []], (new OCA\Scribe\Service\OfflineParts($root . 'none/'))->list());

    $config = new OCA\Scribe\Service\ConfigService();
    $worker = fn () => (new OCA\Scribe\Controller\WorkerController(new class implements OCP\IRequest {}, $config, __DIR__ . '/../../src/'))->script();
    copy(__DIR__ . '/../../src/offlineWorker.js', $root . 'js/scribe-offline.js'); copy(__DIR__ . '/../../src/offlineWorkerOff.js', $root . 'js/scribe-offline-off.js');
    $worker = fn () => (new OCA\Scribe\Controller\WorkerController(new class implements OCP\IRequest {}, $config, $root . 'js/'))->script();
    $on = $worker(); $config->is = false; $off = $worker();
    $check('a script, looked at with every visit', ['application/javascript; charset=utf-8', 'no-cache'], array_values($on->headers));
    $check('switched off, another one takes its place: it goes by itself, and answers nothing', [true, false, true], [str_contains($on->data, "'fetch'"), str_contains($off->data, "addEventListener('fetch'"), str_contains($off->data, 'registration.unregister()')]);
    $class = new ReflectionMethod(OCA\Scribe\Controller\WorkerController::class, 'script');
    $check('also for browsers in which nobody is signed in any more', true, in_array(OCP\AppFramework\Http\Attribute\PublicPage::class, array_map(fn ($a) => $a->getName(), $class->getAttributes()), true));
    exec('rm -r ' . escapeshellarg(rtrim($root, '/')));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
