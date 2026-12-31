<?php
// Run with: php tests/php/textService.php    Which AI writes texts, and what an own server is asked and may answer
declare(strict_types=1);
namespace OCP { interface IAppConfig {} }
namespace OCP\Http\Client { interface IClientService {} }
namespace OCP\TaskProcessing {
    interface IManager {}
    interface ISynchronousProvider {}
    class Task { const STATUS_SCHEDULED = 1; const STATUS_RUNNING = 2; public int $status = 1; public int $id = 5; public function __construct(public string $type, public array $input, public string $app, public ?string $user) {} public function getId(): int { return $this->id; } }
}
namespace OCP\TaskProcessing\Exception { class Exception extends \Exception {} class NotFoundException extends Exception {} class ProcessingException extends \RuntimeException {} }
namespace OCP\TaskProcessing\TaskTypes { class TextToText { const ID = 'core:text2text'; } }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\TaskProcessing { class OwnServerTaskType { const ID = 'scribe:text'; } }
namespace {
    use OCA\Scribe\Service\{NextcloudTasks, ServiceCheck, ServiceSettings, TextService};
    use OCA\Scribe\TaskProcessing\OwnServerProvider;

    require __DIR__ . '/stubs/nextcloud.php';
    foreach (['Service/ServiceSettings', 'Service/NextcloudTasks', 'Service/ServiceCheck', 'Service/TextService', 'TaskProcessing/OwnServerProvider'] as $file) require REPO . "/lib/$file.php";

    $config = new class implements OCP\IAppConfig {
        /** As in Nextcloud: a process reads the settings once, and what others change later it only sees after clearCache() */
        public array $stored = [];
        public bool $isRunning = false;
        public int $cleared = 0;
        public function clearCache(bool $reload = false): void { $this->cleared++; if ($this->isRunning) $this->values = $this->stored; }
        public array $values = [];
        public array $sensitive = [];
        public function getValueString(string $app, string $key, string $default = '', bool $lazy = false): string { return $this->values[$key] ?? $default; }
        public function setValueString(string $app, string $key, string $value, bool $lazy = false, bool $sensitive = false): bool { $this->values[$key] = $value; if ($sensitive) $this->sensitive[$key] = true; return true; }
    };
    $http = new class implements OCP\Http\Client\IClientService {
        public array $requests = [];
        public $answer;
        public function newClient(): object { return $this; }
        public function post(string $url, array $options): object { $this->requests[] = [$url, $options]; return ($this->answer)($options); }
        public array $models = [404, ''];
        public $reply;
        public function get(string $url, array $options): object { $this->requests[] = [$url, $options]; return ($this->reply)(...$this->models); }
    };
    $manager = new class implements OCP\TaskProcessing\IManager {
        public array $types = ['core:text2text' => [], 'scribe:text' => []];
        public array $tasks = [];
        public array $off = [];
        public function getAvailableTaskTypes(bool $showDisabled = false): array { return $showDisabled ? $this->types : array_diff_key($this->types, $this->off); }
        public function scheduleTask($task): void { $this->tasks[] = $task; }
        public array $cancelled = [];
        public function getTasks(?string $userId, ?string $taskTypeId = null, ?string $appId = null, ?string $customId = null, ?int $status = null): array { return $userId === '' && $appId === 'scribe' ? array_filter($this->tasks, fn ($task) => $task->status === $status) : []; }
        public function cancelTask(int $id): void { foreach ($this->tasks as $task) if ($task->id === $id) { $this->cancelled[] = $task->type; $task->status = 5; } }
    };
    $reply = fn (int $status, mixed $body) => new class($status, is_string($body) ? $body : json_encode($body)) {
        public function __construct(private int $status, private string $body) {}
        public function getStatusCode(): int { return $this->status; }
        public function getBody(): string { return $this->body; }
    };
    $says = fn (?string $text, string $reason = 'stop') => fn () => $reply(200, ['choices' => [['finish_reason' => $reason, 'message' => ['content' => $text]]]]);
    $error = function (callable $try): string { try { $try(); return 'none'; } catch (\Throwable $e) { return get_class($e) . ' ' . $e->getMessage() . ' ' . $e->getCode() . ($e->getPrevious() ? ' PREVIOUS' : ''); } };
    $http->reply = $reply;
    $settings = new ServiceSettings($config);
    $service = new TextService($settings, $http, $manager, new NextcloudTasks($manager, $config), new ServiceCheck($settings, $http));

    check('without a choice it is the AI of Nextcloud, as before', ['nextcloud', true], [$service->getSettings()['source'], $service->isReady()]);
    $service->schedule('Hallo', 'anna');
    check('its tasks go to the person who has asked', ['core:text2text', ['input' => 'Hallo'], 'scribe', 'anna'], array_values(array_diff_key((array)$manager->tasks[0], ['id' => 1, 'status' => 1])));
    $manager->types = ['scribe:text' => []];
    check('no other app offers one', [false, 'missing'], [$service->isReady(), $service->nextcloudState()]);
    $manager->types['core:text2text'] = [];
    $manager->off = ['core:text2text' => []];
    check('switched on a moment ago', 'soon', $service->nextcloudState());
    $config->values['ai.taskprocessing_type_preferences'] = '{"core:text2text":false}';
    check('switched off in the AI settings of Nextcloud', [false, 'off'], [$service->isReady(), $service->nextcloudState()]);
    $manager->off = [];
    unset($config->values['ai.taskprocessing_type_preferences']);
    check('there again', 'ready', $service->nextcloudState());

    $service->updateSettings('nextcloud', null, 'other', null);
    check('another setting: what waits goes on waiting', [], $manager->cancelled);
    $service->updateSettings('off', null, null, null);
    check('switched off: what still waits for the AI of Nextcloud never gets there', ['core:text2text'], $manager->cancelled);
    check('switched off: nothing is asked, whatever a browser wants', [false, null, 1], [$service->isReady(), $service->schedule('Hallo', 'anna'), count($manager->tasks)]);

    $service->updateSettings('server', null, null, null);
    check('a server without an address does not count', false, $service->isReady());
    $service->updateSettings(null, 'https://ai.example.org/v1/chat/completions/', ' small ', 'secret');
    check('the address is brought into shape', ['source' => 'server', 'url' => 'https://ai.example.org/v1', 'model' => 'small', 'hasKey' => true], $service->getSettings());
    check('the key is stored encrypted', ['text_key' => true], $config->sensitive);
    $service->schedule('Hallo', 'ben');
    check('now the own server gets the tasks', 'scribe:text', end($manager->tasks)->type);
    foreach (['ftp://a.org', 'https://user:pass@a.org', 'https://a.org/v1?x=1', 'nonsense', 'https://a.org/#x'] as $bad) check("refused: $bad", 'InvalidArgumentException Invalid address 0', $error(fn () => $service->updateSettings(null, $bad, null, null)));
    check('unknown source', 'InvalidArgumentException Unknown source 0', $error(fn () => $service->updateSettings('cloud', null, null, null)));

    $http->answer = $says(' Fertig ');
    $yes = fn () => true;
    check('the answer', 'Fertig', $service->askServer('Mein Text', $yes));
    [$url, $options] = end($http->requests);
    check('what the server gets', ['https://ai.example.org/v1/chat/completions', ['Authorization' => 'Bearer secret'], ['model' => 'small', 'messages' => [['role' => 'user', 'content' => 'Mein Text']]], false], [$url, $options['headers'], $options['json'], $options['allow_redirects']]);
    $http->answer = $says("<think>\nHm, 1 < 2.\n</think>\n\nFertig");
    check('without what the model has thought', 'Fertig', $service->askServer('x', $yes));
    $http->answer = $says("Hm.\n</think>\nFertig");
    check('also if the beginning of it is missing', 'Fertig', $service->askServer('x', $yes));
    $http->answer = $says('Nur der Anf', 'length');
    check('a cut answer is none', true, str_contains($error(fn () => $service->askServer('x', $yes)), 'cut off'));
    foreach ([['', 'empty answer'], ['<think>only this</think>', 'empty answer'], [null, 'no usable text']] as [$text, $what]) {
        $http->answer = $says($text);
        check("nothing usable: $what", true, str_contains($error(fn () => $service->askServer('x', $yes)), $what));
    }
    $http->answer = fn () => $reply(401, '{"error":"no: Mein geheimer Text"}');
    check('wrong key: the status, and nothing of what the server says', 'RuntimeException The server for texts answered with status 401 and no usable text 401', $error(fn () => $service->askServer('x', $yes)));
    $http->answer = function () { throw new LogicException('Mein geheimer Text'); };
    check('an error does not take the text along', 'RuntimeException The server for texts could not be reached: LogicException 0', $error(fn () => $service->askServer('Mein geheimer Text', $yes)));

    // A worker of Nextcloud lives for minutes or longer. Meanwhile the administrators change something.
    $config->isRunning = true;
    $known = $config->values;
    $http->answer = $says('Fertig');
    $config->stored = ['text_url' => 'https://new.example.org/v1', 'text_key' => 'new secret'] + $known;
    $service->askServer('Mein Text', $yes);
    [$url, $options] = end($http->requests);
    check('another address: nothing goes to the old one, and the old key goes nowhere', ['https://new.example.org/v1/chat/completions', 'Bearer new secret'], [$url, $options['headers']['Authorization']]);
    foreach (['off', 'nextcloud'] as $source) {
        [$config->values, $config->stored, $count] = [$known, ['text_source' => $source] + $known, count($http->requests)];
        check("now it is “{$source}”: no text is sent", ['RuntimeException No server for texts is set up 0', $count], [$error(fn () => $service->askServer('Mein Text', $yes)), count($http->requests)]);
    }
    [$config->values, $config->stored] = [['text_source' => 'off'], $known];
    check('a server was entered after the worker had begun', 'Fertig', $service->askServer('Mein Text', $yes));
    $config->isRunning = false;
    $config->values = $known;

    $curl = fn (int $number) => function () use ($number) { throw new RuntimeException("cURL error $number: something about Mein geheimer Text for https://ai.example.org"); };
    $list = fn (string ...$names) => [200, json_encode(['data' => array_map(fn ($name) => ['id' => $name], $names)])];
    foreach ([
        ['works', $says('OK'), [404, ''], ['works' => true]],
        ['the key is refused', fn () => $reply(401, 'geheim'), [404, ''], ['works' => false, 'problem' => 'key']],
        ['the model is not on its list', fn () => $reply(404, 'geheim'), $list('big', 'large'), ['works' => false, 'problem' => 'model']],
        ['some answer 400 then', fn () => $reply(400, 'geheim'), $list('big'), ['works' => false, 'problem' => 'model']],
        ['the model is on its list', fn () => $reply(404, 'geheim'), $list('small'), ['works' => false, 'problem' => 'notFound']],
        ['as Ollama writes it', fn () => $reply(404, 'geheim'), $list('small:latest'), ['works' => false, 'problem' => 'notFound']],
        ['no list', fn () => $reply(404, 'geheim'), [404, 'geheim'], ['works' => false, 'problem' => 'notFound']],
        ['a strange list', fn () => $reply(404, 'geheim'), [200, '{"data":[{"id":5},"x"]}'], ['works' => false, 'problem' => 'notFound']],
        ['it leads somewhere else', fn () => $reply(302, ''), [404, ''], ['works' => false, 'problem' => 'notFound']],
        ['too many requests', fn () => $reply(429, 'geheim'), [404, ''], ['works' => false, 'problem' => 'status', 'status' => 429]],
        ['an error of the server', fn () => $reply(503, 'geheim'), [404, ''], ['works' => false, 'problem' => 'status', 'status' => 503]],
        ['a web page', fn () => $reply(200, '<html>geheim'), [404, ''], ['works' => false, 'problem' => 'answer']],
        ['a cut answer', $says('O', 'length'), [404, ''], ['works' => false, 'problem' => 'answer']],
        ['nobody there', $curl(7), [404, ''], ['works' => false, 'problem' => 'away']],
        ['no such name', $curl(6), [404, ''], ['works' => false, 'problem' => 'away']],
        ['too slow', $curl(28), [404, ''], ['works' => false, 'problem' => 'slow']],
        ['its certificate is not known', $curl(60), [404, ''], ['works' => false, 'problem' => 'certificate']],
    ] as [$name, $http->answer, $http->models, $expected]) check("test: $name", $expected, $service->check());
    $http->answer = $curl(7);
    check('of an error only the number is kept', 'RuntimeException The server for texts could not be reached: RuntimeException (cURL error 7) 0', $error(fn () => $service->askServer('x', $yes)));

    // As curl does it: the function is called again and again, and anything but 0 ends the request
    $waits = function (array $options) use ($says) {
        $look = $options['curl'][CURLOPT_XFERINFOFUNCTION];
        for ($end = microtime(true) + 7; microtime(true) < $end; usleep(100_000)) if ($look() !== 0) throw new Exception('aborted');
        return $says('zu spät')();
    };
    $http->answer = $waits;
    $asked = 0;
    $begin = microtime(true);
    check('nobody waits any more: hang up', null, $service->askServer('x', function () use (&$asked) { $asked++; return false; }));
    check('after some seconds, and asked only once', [true, 1], [microtime(true) - $begin < 6.5, $asked]);

    $provider = new OwnServerProvider($service);
    $http->answer = $says('Fertig');
    check('as a provider of Nextcloud', ['output' => 'Fertig'], $provider->process('anna', ['input' => 'x'], fn () => true));
    check('the task was deleted meanwhile: its answer goes nowhere', ['output' => ''], $provider->process('anna', ['input' => 'x'], function () { throw new OCP\TaskProcessing\Exception\NotFoundException(); }));
    $http->answer = fn () => $reply(500, 'x');
    try { $provider->process('anna', ['input' => 'Mein geheimer Text'], fn () => true); $trace = 'no error'; } catch (\Throwable $e) { $trace = get_class($e) . print_r($e->getTrace(), true) . ($e->getPrevious() ? 'PREVIOUS' : ''); }
    check('an error of the provider has nothing that Nextcloud could log', [true, false, false], [str_starts_with($trace, 'OCP\TaskProcessing\Exception\ProcessingException'), str_contains($trace, 'geheimer'), str_contains($trace, 'PREVIOUS')]);

    $service->updateSettings(null, 'https://other.example.org', null, null);
    check('the key does not go to another address', false, $service->getSettings()['hasKey']);
    check('speech has settings of its own', 'off', (new ServiceSettings($config))->read('speech', 'off')['source']);
    $http->requests = [];
    foreach (['nextcloud', 'off'] as $source) {
        $config->values = ['text_source' => $source, 'text_url' => 'https://old.example.org/v1'];
        check("a task that was waiting: the server before gets nothing once \"$source\" is chosen", ['RuntimeException No server for texts is set up 0', []], [$error(fn () => $service->askServer('secret', fn () => true)), $http->requests]);
    }
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
