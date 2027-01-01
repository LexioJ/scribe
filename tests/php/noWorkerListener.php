<?php
// Run with: php tests/php/noWorkerListener.php    A script for every page of the platform, but only while the switch is off
declare(strict_types=1);
namespace OCP\EventDispatcher { class Event {} interface IEventListener {} }
namespace OCP\AppFramework\Http\Events { class BeforeTemplateRenderedEvent extends \OCP\EventDispatcher\Event {} }
namespace OCP { class Util { public static array $scripts = []; public static function addScript(string $app, string $file): void { self::$scripts[] = "$app/$file"; } } }
namespace Psr\Log { interface LoggerInterface {} }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Service {
    class ConfigService { public bool|\Throwable $is = true; public function getStartsOffline(): bool { if ($this->is instanceof \Throwable) throw $this->is; return $this->is; } }
    class Failure { public static function describe(\Throwable $e): string { return get_class($e); } }
}
namespace {
    require __DIR__ . '/../../lib/Listener/NoWorkerListener.php';
    $failed = 0;
    $check = function (string $what, $expected, $actual) use (&$failed) {
        $ok = $expected === $actual;
        echo $ok ? 'ok   ' : 'FAIL ', $what, $ok ? '' : ': ' . json_encode($actual), "\n";
        $failed += $ok ? 0 : 1;
    };
    $log = new class implements Psr\Log\LoggerInterface { public array $lines = []; public function error(string $line): void { $this->lines[] = $line; } };
    $config = new OCA\Scribe\Service\ConfigService();
    $listener = new OCA\Scribe\Listener\NoWorkerListener($config, $log);
    $page = new OCP\AppFramework\Http\Events\BeforeTemplateRenderedEvent();
    $listener->handle($page);
    $check('switched on, nothing is loaded anywhere', [], OCP\Util::$scripts);
    $config->is = false; $listener->handle($page); $listener->handle(new OCP\EventDispatcher\Event());
    $check('switched off, one script for a page', ['scribe/scribe-offline-gone'], OCP\Util::$scripts);
    $config->is = new RuntimeException('Eva'); $listener->handle($page);
    $check('a problem keeps nobody from any page, and the log knows it', ['[Scribe] Could not take the worker away: RuntimeException'], $log->lines);
    $check('the file is there', true, is_file(__DIR__ . '/../../src/offlineWorkerGone.js'));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
