<?php
// Run with: php tests/php/pageController.php    Whether the page of Scribe may open the microphone, also on a server without Talk, and what its heading says
declare(strict_types=1);
namespace OCP { interface IRequest {} class Util { public static function addScript(...$a): void {} public static array $styles = []; public static function addStyle(...$a): void { self::$styles[] = $a[1]; } } }
namespace OCP\AppFramework { class Controller { public function __construct(string $app, \OCP\IRequest $request) {} } }
namespace OCP\AppFramework\Http {
    class ContentSecurityPolicy { public function addAllowedScriptDomain(string $domain): void {} public array $media = []; public function addAllowedMediaDomain(string $domain): void { $this->media[] = $domain; } public function allowEvalWasm(bool $is): void {} }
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
namespace Psr\Log { interface LoggerInterface { public function error($message, array $context = []); } }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Service {
    class RecorderPage { public function prepare(string $user): void {} public function allowSpeechServer($csp): void {} }
    class CallDocumentsService { public function ownTranscripts(string $user): array { return []; } }
    class ConfigService { public static bool $keeps = true; public function getKeepsUnsent(): bool { return self::$keeps; } public static bool $offline = true; public function getStartsOffline(): bool { return self::$offline; } }
    class OfflineParts { public function list(): array { return ['all' => ['js/scribe-main.mjs'], 'whisper' => []]; } }
    class JournalKeys { public static bool $fails = false; public function forBrowser(string $user): array { return self::$fails ? throw new \RuntimeException('no key') : ['key' => "key of $user", 'owner' => '7']; } }
    class TextService { public function isReady(): bool { return false; } }
}
namespace {
    require __DIR__ . '/../../lib/Service/Failure.php';
    require __DIR__ . '/../../lib/Controller/PageController.php';
    $failed = 0;
    $check = function (string $what, $expected, $actual) use (&$failed) {
        $ok = $expected === $actual;
        echo $ok ? 'ok   ' : 'FAIL ', $what, $ok ? '' : ': ' . json_encode($actual), "\n";
        $failed += $ok ? 0 : 1;
    };
    $state = new class implements OCP\AppFramework\Services\IInitialState { public function provideInitialState(string $key, $data): void { $this->given[$key] = $data; } public array $given = []; };
    $log = new class implements Psr\Log\LoggerInterface { public array $lines = []; public function error($message, array $context = []) { $this->lines[] = $message; } };
    $page = new OCA\Scribe\Controller\PageController(new class implements OCP\IRequest {}, new OCA\Scribe\Service\RecorderPage(), new OCA\Scribe\Service\CallDocumentsService(), new OCA\Scribe\Service\TextService(), $state, new OCA\Scribe\Service\ConfigService(), new OCA\Scribe\Service\JournalKeys(), new OCA\Scribe\Service\OfflineParts(), $log, 'anna');
    // Nextcloud forbids it to every page. Talk allows it everywhere, so without this nobody notices it on a server with Talk.
    $check('this page may use the microphone, no other address and nothing else', [['addAllowedMicrophoneDomain', "'self'"]], $page->index()->policy?->allowed);
    // Nextcloud puts it into the hidden main heading. Without it a screen reader hears the name of the whole platform there.
    $check('the main heading names Scribe', 'Scribe', $page->index()->params['pageTitle'] ?? null);

    // Recordings that wait in the browser
    $check('the page gets the key of this user', ['key' => 'key of anna', 'owner' => '7', 'keeps' => true], $state->given['journal']);
    OCA\Scribe\Service\ConfigService::$keeps = false; $page->index();
    $check('switched off, what is there already can still be sent', ['key' => 'key of anna', 'owner' => '7', 'keeps' => false], $state->given['journal']);
    OCA\Scribe\Service\ConfigService::$keeps = true; OCA\Scribe\Service\JournalKeys::$fails = true; $page->index();
    $check('without a key the page opens all the same, and the log knows why', [['key' => null, 'owner' => null, 'keeps' => false], 1, 1], [$state->given['journal'], count($log->lines), preg_match('/no key/', $log->lines[0])]);

    $check('what the browser may keep to open without a connection', ['isOn' => true, 'parts' => ['all' => ['js/scribe-main.mjs'], 'whisper' => []]], $state->given['offline']);
    OCA\Scribe\Service\ConfigService::$offline = false; $page->index();
    $check('… and nothing if it is switched off', ['isOn' => false, 'parts' => ['all' => [], 'whisper' => []]], $state->given['offline']);

    // The bar of Nextcloud only goes in the window of the installed app, src/window.css says the rest
    $styles = function (...$args) use ($page) { \OCP\Util::$styles = []; $page->index(...$args); return \OCP\Util::$styles; };
    $check('the bar of Nextcloud stays on the page', [['scribe-main'], ['scribe-main']], [$styles(), $styles('other')]);
    $check('… and may go in the window of its own', ['scribe-window', 'scribe-main'], $styles('own'));

    $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator(__DIR__ . '/../../lib', FilesystemIterator::SKIP_DOTS));
    $where = array_keys(array_filter(iterator_to_array($files), fn ($file) => preg_match('/FeaturePolic/', file_get_contents((string)$file)) === 1));
    $check('no other page is changed', ['PageController.php'], array_map('basename', $where));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
