<?php
// Run with: php tests/php/keyListener.php    A script on every page for users and where somebody signs in, on no public page
declare(strict_types=1);
namespace OCP\EventDispatcher { class Event {} interface IEventListener {} }
namespace OCP\AppFramework\Http\Events { class BeforeTemplateRenderedEvent extends \OCP\EventDispatcher\Event { public function __construct(private bool $is, private string $as) {} public function isLoggedIn(): bool { return $this->is; } public function getResponse(): object { $as = $this->as; return new class($as) { public function __construct(private string $as) {} public function getRenderAs(): string { return $this->as; } }; } } class BeforeLoginTemplateRenderedEvent extends \OCP\EventDispatcher\Event {} }
namespace OCP { class Util { public static array $scripts = []; public static function addScript(string $app, string $file): void { self::$scripts[] = "$app/$file"; } } }
namespace Psr\Log { interface LoggerInterface {} }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Service {
    class ConfigService { public bool|\Throwable $is = true; public function getKeepsUnsent(): bool { if ($this->is instanceof \Throwable) throw $this->is; return $this->is; } }
    class Failure { public static function describe(\Throwable $e): string { return get_class($e); } }
}
namespace {
    require __DIR__ . '/../../lib/Listener/KeyListener.php';
    $failed = 0;
    $check = function (string $what, $expected, $actual) use (&$failed) {
        $ok = $expected === $actual;
        echo $ok ? 'ok   ' : 'FAIL ', $what, $ok ? '' : ': ' . json_encode($actual), "\n";
        $failed += $ok ? 0 : 1;
    };
    $log = new class implements Psr\Log\LoggerInterface { public array $lines = []; public function error(string $line): void { $this->lines[] = $line; } };
    $config = new OCA\Scribe\Service\ConfigService();
    $listener = new OCA\Scribe\Listener\KeyListener($config, $log);
    $page = fn (bool $isLoggedIn, string $as) => new OCP\AppFramework\Http\Events\BeforeTemplateRenderedEvent($isLoggedIn, $as);
    foreach ([$page(false, 'user'), $page(true, 'public'), $page(true, 'guest'), new OCP\EventDispatcher\Event()] as $other) { $listener->handle($other); }
    $check('nothing on public pages, and nothing for nobody', [], OCP\Util::$scripts);
    $listener->handle($page(true, 'user')); $listener->handle(new OCP\AppFramework\Http\Events\BeforeLoginTemplateRenderedEvent());
    $check('pages for users, and where somebody signs in', ['scribe/scribe-offline-key', 'scribe/scribe-offline-key'], OCP\Util::$scripts);
    $config->is = false; $listener->handle($page(true, 'user'));
    $check('browsers keep nothing, so there are no keys', 2, count(OCP\Util::$scripts));
    $config->is = new RuntimeException('Eva'); $listener->handle($page(true, 'user'));
    $check('a problem keeps nobody from any page, and the log knows it', ['[Scribe] Could not look after the keys in the browser: RuntimeException'], $log->lines);
    $check('the file is there', true, is_file(__DIR__ . '/../../src/offlineKey.js'));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
