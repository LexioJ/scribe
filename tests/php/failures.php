<?php
// Run with: php tests/php/failures.php    What gets into the log if something fails, and what the browser gets to know
declare(strict_types=1);
namespace OCP { interface IRequest {} interface IAppConfig {} }
namespace OCP\DB { class DriverException extends \Exception {} }
namespace OCP\AppFramework { class Controller {} class Middleware { public function beforeController(Controller $controller, string $methodName) {} public function afterException(Controller $controller, string $methodName, \Exception $exception) { throw $exception; } } }
namespace OCP\AppFramework\Http { class JSONResponse { public function __construct(public array $data = [], public int $status = 200) {} } class ParameterOutOfRangeException extends \OutOfRangeException {} }
namespace OC\AppFramework\Middleware\Security\Exceptions { class NotAdminException extends \Exception {} }
namespace OC\Security\RateLimiting\Exception { class RateLimitExceededException extends \Exception {} }
namespace OCP\BackgroundJob { class QueuedJob { public function __construct($time) {} public function start(): void { $this->run(['id' => 1]); } } class TimedJob extends QueuedJob { protected function setInterval(int $s): void {} } }
namespace OCP\EventDispatcher { class Event {} interface IEventListener {} }
namespace OCP\User\Events { class UserDeletedEvent extends \OCP\EventDispatcher\Event { public function getUser() { return new class { public function getUID(): string { return 'emma'; } }; } } }
namespace OCP\TaskProcessing { interface IManager {} class Task { const STATUS_SUCCESSFUL = 1; const STATUS_FAILED = 2; const STATUS_CANCELLED = 3; } }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Db { class RecordingMapper { public function find(int $id) { throw $GLOBALS['fault']; } } }
namespace OCA\Scribe\Service { class JournalKeys { public array $done = []; public function deleteAllOf(string $user) { $this->done[] = $user; throw $GLOBALS['fault']; } } class SoundsService { public array $done = []; public function deleteAllOf(string $user) { $this->done[] = $user; throw $GLOBALS['fault']; } } class ReworkService { public array $done = []; public function run() {} public function cleanUp() { $this->done[] = 'cleanUp'; throw $GLOBALS['fault']; } public function deleteAllOf(string $user) { $this->done[] = $user; throw $GLOBALS['fault']; } } }
namespace OCA\Scribe\Controller {
    class ThingController extends \OCP\AppFramework\Controller {
        /** As Nextcloud's own functions below those of Scribe: nobody can mark their arguments */
        public function store(string $text) { return $this->write($text); }
        private function write(string $text) { throw $GLOBALS['fault']; }
    }
}
namespace {
    require __DIR__ . '/stubs/nextcloud.php';
    foreach (['Middleware/FailureMiddleware', 'BackgroundJob/ReworkRecording', 'BackgroundJob/CleanUpRecordings', 'BackgroundJob/CleanUpAiTasks', 'Listener/UserDeletedListener'] as $file) require REPO . "/lib/$file.php";
    ini_set('zend.exception_ignore_args', '0');

    $log = new class implements Psr\Log\LoggerInterface {
        public array $lines = [];
        public function error($m, array $c = []) { $this->lines[] = $m . ($c ? ' WITH ' . implode(',', array_keys($c)) : ''); }
        public function warning($m, array $c = []) { $this->error($m, $c); } public function debug($m, array $c = []) { $this->error($m, $c); }
    };
    $request = new class implements OCP\IRequest { public string $accept = 'application/json, text/plain, */*'; public function getHeader(string $name): string { return $this->accept; } };
    /** One request, in the order of Nextcloud's Dispatcher and MiddlewareDispatcher: its own checks, that of Scribe, the method */
    $ask = function (?Exception $refusal = null) use ($log, $request): mixed {
        $security = new class($refusal) extends OCP\AppFramework\Middleware {
            public function __construct(private ?Exception $refusal) {}
            public function beforeController($c, $m) { if ($this->refusal) throw $this->refusal; }
            public function afterException($c, $m, $e) { if (str_starts_with(get_class($e), 'OC\\') || $e instanceof OCP\AppFramework\Http\ParameterOutOfRangeException) return 'Nextcloud answers ' . get_class($e); throw $e; }
        };
        $all = [$security, new OCA\Scribe\Middleware\FailureMiddleware($request, $log)];
        $controller = new OCA\Scribe\Controller\ThingController();
        try {
            foreach ($all as $one) $one->beforeController($controller, 'store');
            return $controller->store('SPOKEN');
        } catch (Throwable $e) {
            if (!$e instanceof Exception) $e = new Exception($e->getMessage(), 0, $e);
            foreach (array_reverse($all) as $one) try { return $one->afterException($controller, 'store', $e); } catch (Exception $e) {}
            return $e;
        }
    };
    $about = function (Throwable $e): string { $text = ''; for (; $e; $e = $e->getPrevious()) $text .= $e->getMessage() . print_r(array_column($e->getTrace(), 'args'), true); return $text; };

    $fault = new RuntimeException('The disk is full');
    $answer = $ask();
    check('a fault: 500 as JSON', [500, []], [$answer->status, $answer->data]);
    check('one line in the log says where and why, without the exception', [true, 1], [(bool)preg_match('/^\[Scribe\] ThingController::store failed\. RuntimeException: The disk is full \(failures\.php:\d+\)$/', $log->lines[0]), count($log->lines)]);
    $fault = new TypeError('must be of type int');
    $ask();
    check('an error of PHP as well', true, str_contains($log->lines[1], 'TypeError: must be of type int'));
    $fault = new OCP\DB\DriverException('could not store', 5, new PDOException('SQLSTATE[23502]: Failing row contains (1, SPOKEN)'));
    $ask();
    check('a database repeats values: only the number', [true, false], [str_contains($log->lines[2], 'SQLSTATE[23502]'), str_contains($log->lines[2], 'SPOKEN')]);

    $log->lines = [];
    $request->accept = 'text/html,application/xhtml+xml';
    $fault = new RuntimeException('The disk is full');
    $page = $ask();
    check('a page: Nextcloud shows its own error and writes it down itself …', [true, []], [$page instanceof RuntimeException && str_contains($page->getMessage(), 'The disk is full'), $log->lines]);
    check('… without what was said', false, str_contains($about($page), 'SPOKEN'));
    foreach (['text/html', 'application/json'] as $request->accept) {
        foreach ([new OC\AppFramework\Middleware\Security\Exceptions\NotAdminException('no'), new OC\Security\RateLimiting\Exception\RateLimitExceededException('slow down')] as $refusal) {
            check('Nextcloud refuses it itself: ' . get_class($refusal), 'Nextcloud answers ' . get_class($refusal), $ask($refusal));
        }
        $refusal = new DomainException('of another app');
        check('whatever comes before the method is no fault of Scribe', $refusal, $ask($refusal));
        $fault = new OCP\AppFramework\Http\ParameterOutOfRangeException('id');
        check('a wrong parameter, noticed while the method is called', 'Nextcloud answers ' . get_class($fault), $ask());
    }
    check('and none of that is in the log of Scribe', [], $log->lines);

    $fault = new RuntimeException('The database is away');
    $time = new class implements OCP\AppFramework\Utility\ITimeFactory { public function getTime(): int { return 1; } };
    $world = new World();
    [$rework, $tasks] = [new OCA\Scribe\Service\ReworkService(), new class implements OCP\TaskProcessing\IManager { public function getTasks(string $user, string $appId) { throw $GLOBALS['fault']; } }];
    (new OCA\Scribe\BackgroundJob\ReworkRecording($time, new OCA\Scribe\Db\RecordingMapper(), $rework, $log))->start();
    (new OCA\Scribe\BackgroundJob\CleanUpRecordings($time, $rework, $world->service, $log))->start();
    (new OCA\Scribe\BackgroundJob\CleanUpAiTasks($time, $tasks, $log))->start();
    $sounds = new OCA\Scribe\Service\SoundsService();
    (new OCA\Scribe\Listener\UserDeletedListener($rework, $world->service, $world->documents, $sounds, $keys = new OCA\Scribe\Service\JournalKeys(), $log))->handle(new OCP\User\Events\UserDeletedEvent());
    // The stand-in of the notes has no table for users, that is a fault as well
    check('jobs and listeners end, each fault with a line of its own', [7, 6], [count(preg_grep('/^\[Scribe\] [^\n]+ \(\w+\.php:\d+\)$/', $log->lines)), count(preg_grep('/The database is away/', $log->lines))]);
    check('and nothing is left out because something else has failed', ['cleanUp', 'emma', 'emma', 'emma'], [...$rework->done, ...$sounds->done, ...$keys->done]);

    // An exception must never be given to the log, and the second protection must stay
    $code = '';
    foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator(REPO . '/lib', FilesystemIterator::SKIP_DOTS)) as $file) $code .= file_get_contents($file->getPathname());
    check('no exception goes into the log', 0, preg_match_all('/\'exception\'\s*=>\s*\$\w+\s*[,\]]/', $code));
    foreach (['turns', 'live', 'accounts', 'labels', 'words', 'word', 'heard', 'values', 'state', 'key', 'details'] as $name) {
        check("where Scribe takes over \$$name, it is marked", 1, preg_match('/#\[\\\\SensitiveParameter\] \??\w+ \$' . $name . '\b/', $code));
    }
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
