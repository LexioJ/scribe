<?php
// Run with: php tests/php/pageController.php    Whether the page of Scribe may open the microphone, also on a server without Talk, and what its heading says
declare(strict_types=1);
namespace OCP { interface IRequest {} class Util { public static function addScript(...$a): void {} public static function addStyle(...$a): void {} } }
namespace OCP\AppFramework { class Controller { public function __construct(string $app, \OCP\IRequest $request) {} } }
namespace OCP\AppFramework\Http {
    class ContentSecurityPolicy { public function addAllowedScriptDomain(string $domain): void {} public function allowEvalWasm(bool $is): void {} }
    /** Everything somebody allows is written down */
    class FeaturePolicy { public array $allowed = []; public function __call(string $name, array $args): static { $this->allowed[] = [$name, ...$args]; return $this; } }
    class TemplateResponse {
        public ?FeaturePolicy $policy = null;
        public function __construct(string $app, string $template, public array $params = []) {}
        public function setContentSecurityPolicy(ContentSecurityPolicy $csp): static { return $this; }
        public function setFeaturePolicy(FeaturePolicy $policy): static { $this->policy = $policy; return $this; }
    }
}
namespace OCP\AppFramework\Http\Attribute { #[\Attribute] class NoAdminRequired {} #[\Attribute] class NoCSRFRequired {} }
namespace OCP\AppFramework\Services { interface IInitialState { public function provideInitialState(string $key, $data): void; } }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Service {
    class RecorderPage { public function prepare(string $user): void {} public function allowSpeechServer($csp): void {} }
    class CallDocumentsService { public function ownTranscripts(string $user): array { return []; } }
    class TextService { public function isReady(): bool { return false; } }
}
namespace {
    require __DIR__ . '/../../lib/Controller/PageController.php';
    $failed = 0;
    $check = function (string $what, $expected, $actual) use (&$failed) {
        $ok = $expected === $actual;
        echo $ok ? 'ok   ' : 'FAIL ', $what, $ok ? '' : ': ' . json_encode($actual), "\n";
        $failed += $ok ? 0 : 1;
    };
    $state = new class implements OCP\AppFramework\Services\IInitialState { public function provideInitialState(string $key, $data): void {} };
    $page = new OCA\Scribe\Controller\PageController(new class implements OCP\IRequest {}, new OCA\Scribe\Service\RecorderPage(), new OCA\Scribe\Service\CallDocumentsService(), new OCA\Scribe\Service\TextService(), $state, 'anna');
    // Nextcloud forbids it to every page. Talk allows it everywhere, so without this nobody notices it on a server with Talk.
    $check('this page may use the microphone, no other address and nothing else', [['addAllowedMicrophoneDomain', "'self'"]], $page->index()->policy?->allowed);
    // Nextcloud puts it into the hidden main heading. Without it a screen reader hears the name of the whole platform there.
    $check('the main heading names Scribe', 'Scribe', $page->index()->params['pageTitle'] ?? null);

    $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator(__DIR__ . '/../../lib', FilesystemIterator::SKIP_DOTS));
    $where = array_keys(array_filter(iterator_to_array($files), fn ($file) => preg_match('/FeaturePolic/', file_get_contents((string)$file)) === 1));
    $check('no other page is changed', ['PageController.php'], array_map('basename', $where));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
