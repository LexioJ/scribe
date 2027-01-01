<?php
// Run with: php tests/php/manifestMiddleware.php    Only one manifest in the page of Scribe, from the beginning
declare(strict_types=1);
namespace OCP { interface IRequest { public function getRequestUri(): string; } }
namespace OCP\AppFramework { class Controller {} class Middleware { public function beforeOutput($controller, $methodName, $output) { return $output; } } }
namespace OCA\Scribe\Controller { class PageController extends \OCP\AppFramework\Controller {} class TalkController extends \OCP\AppFramework\Controller {} }
namespace {
    require __DIR__ . '/../../lib/Middleware/ManifestMiddleware.php';
    use OCA\Scribe\Controller\{PageController, TalkController};
    $failed = 0;
    $check = function (string $what, $expected, $actual) use (&$failed) {
        $ok = $expected === $actual;
        echo $ok ? 'ok   ' : 'FAIL ', $what, $ok ? '' : ': ' . json_encode($actual), "\n";
        $failed += $ok ? 0 : 1;
    };
    // As Nextcloud 34 and 35 write it
    $page = fn (string $address) => "<head>\n\t\t<link rel=\"apple-touch-icon\" href=\"/icon.png\">\n\t\t<link rel=\"manifest\" href=\"$address\" crossorigin=\"use-credentials\">\n</head><body>rel=\"manifest\" href=\"x\"</body>";
    $theirs = $page('/apps/theming/manifest/scribe?v=1');
    $ask = fn (string $uri, string $output, $controller = new PageController(), string $method = 'index') => (new OCA\Scribe\Middleware\ManifestMiddleware(new class($uri) implements OCP\IRequest { public function __construct(private string $uri) {} public function getRequestUri(): string { return $this->uri; } }))->beforeOutput($controller, $method, $output);
    foreach (['/apps/scribe/', '/index.php/apps/scribe/', '/cloud/apps/scribe/?window=own', '/apps/scribe/?x=/a'] as $uri) $check("beside the page: $uri", $page('manifest'), $ask($uri, $theirs));
    $check('without a slash at the end it is the same place', $page('scribe/manifest'), $ask('/apps/scribe?window=own', $theirs));
    $check('nothing of the address gets into the page', $page('scribe/manifest'), $ask('/apps/scribe/"><script>', $theirs));
    $check('no other page of Scribe', $theirs, $ask('/apps/scribe/', $theirs, new TalkController()));
    $check('no other method', $theirs, $ask('/apps/scribe/', $theirs, method: 'show'));
    $check('a page without one stays as it is', '<html>x</html>', $ask('/apps/scribe/', '<html>x</html>'));
    $check('large pages as well', true, str_contains($ask('/apps/scribe/', $theirs . str_repeat('x', 3_000_000)), 'href="manifest"'));
    // The app has to know it
    $check('it is in use', true, str_contains(file_get_contents(__DIR__ . '/../../lib/AppInfo/Application.php'), 'ManifestMiddleware::class'));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
