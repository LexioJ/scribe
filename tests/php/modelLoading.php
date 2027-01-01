<?php
// Run with: php tests/php/modelLoading.php    Large model files: loaded from a server of its own here, never from outside
declare(strict_types=1);
namespace OCP { interface IConfig {} interface ITempManager {} }
namespace OCP\Files { interface IAppData {} class NotFoundException extends \Exception {} }
namespace OCP\Files\SimpleFS { interface ISimpleFolder {} }
namespace OCP\AppFramework\Http {
    /** Sends a stream, as the one of Nextcloud 34 and 35 */
    class FileDisplayResponse { public array $headers = []; public function __construct(private $file) {} public function addHeader(string $n, string $v): void { $this->headers[$n] = $v; } public function send($out): int { return stream_copy_to_stream($this->file->read(), $out); } }
}
namespace {
    use OCP\Files\NotFoundException;
    ini_set('memory_limit', '128M');
    require __DIR__ . '/stubs/nextcloud.php';
    require __DIR__ . '/stubs/modelContent.php';
    require REPO . '/lib/Service/ModelProblem.php';
    require REPO . '/lib/Service/ModelService.php';

    // Some hosters switch this function off. Called by the test below, in a PHP without it.
    if (($argv[1] ?? '') === 'free-space') {
        $service = (new ReflectionClass(OCA\Scribe\Service\ModelService::class))->newInstanceWithoutConstructor();
        echo json_encode((new ReflectionMethod($service, 'freeSpace'))->invoke($service, sys_get_temp_dir()));
        exit;
    }

    $home = sys_get_temp_dir() . '/scribe-models-' . bin2hex(random_bytes(6));
    mkdir("$home/tmp", 0700, true); mkdir("$home/data");
    putenv("REQUESTS=$home/requests"); touch("$home/requests");
    $port = (function (): int { $s = stream_socket_server('tcp://127.0.0.1:0'); $p = (int)substr(strrchr(stream_socket_get_name($s, false), ':'), 1); fclose($s); return $p; })();
    $server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", __DIR__ . '/stubs/modelServer.php'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
    register_shutdown_function(function () use (&$server, $home) { proc_terminate($server); exec('rm -r ' . escapeshellarg($home)); });
    for ($i = 0; $i < 100 && !@fsockopen('127.0.0.1', $port); $i++) usleep(50_000);

    /** On the disk, and nobody may read a whole file */
    class StoredFile {
        public static int $refuses = 0; // so many bytes fit
        public static ?Closure $before = null; // somebody else is faster
        public function __construct(public string $path) {}
        public function getName(): string { return basename($this->path); }
        public function getSize(): int { clearstatcache(); return filesize($this->path); }
        public function getContent(): string { throw new Exception('the whole file in the memory'); }
        public function putContent($data): void { if (!is_resource($data)) throw new Exception('not a stream'); if (self::$before) (self::$before)($this->path); $to = fopen($this->path, 'w'); self::$refuses ? stream_copy_to_stream($data, $to, self::$refuses) : stream_copy_to_stream($data, $to); fclose($to); fclose($data); }
        public function read() { return fopen($this->path, 'r'); }
        public function delete(): void { unlink($this->path); }
    }
    class StoredFolder implements OCP\Files\SimpleFS\ISimpleFolder, OCP\Files\IAppData {
        public function __construct(public string $path) {}
        public function getFolder(string $n): self { return is_dir("$this->path/$n") ? new self("$this->path/$n") : throw new NotFoundException(); }
        public function newFolder(string $n): self { mkdir("$this->path/$n"); return $this->getFolder($n); }
        public function getFile(string $n): StoredFile { return is_file("$this->path/$n") ? new StoredFile("$this->path/$n") : throw new NotFoundException(); }
        public function delete(): void { exec('rm -r ' . escapeshellarg($this->path)); }
        public function newFile(string $n, $data = null): StoredFile { $file = new StoredFile("$this->path/$n"); $file->putContent($data); return $file; }
    }
    $hash = function (string $name): string { $h = hash_init('sha256'); foreach (content($name, 0, SIZES[$name]) as $p) hash_update($h, $p); return hash_final($h); };
    $entry = fn (string $name, int $less = 0): array => ['bytes' => SIZES[$name] - $less, 'sha256' => $hash($name)];
    $models = ['invented/all' => ['config.json' => $entry('config.json'), 'onnx/small.onnx' => $entry('onnx/small.onnx'), 'onnx/large.onnx_data' => $entry('onnx/large.onnx_data')], 'invented/small' => ['config.json' => $entry('config.json'), 'onnx/small.onnx' => $entry('onnx/small.onnx')], 'invented/larger' => ['onnx/small.onnx' => $entry('onnx/small.onnx', 1)]];
    eval('class TestModels extends OCA\Scribe\Service\ModelService { protected const MODELS = ' . var_export(array_map(fn (array $files): array => ['revision' => 'v1', 'files' => $files], $models), true) . ';
        public string $address; public ?float $free = 1e12; public array $pauses = [];
        protected function buildUrl(string $id, string $revision, string $file): string { return "$this->address/$id/resolve/$revision/$file"; }
        protected function pause(int $try): void { $this->pauses[] = $try; }
        public ?float $freeInTemp = null; public bool $isSame = true;
        protected function freeSpace(string $folder): ?float { return str_ends_with($folder, "/tmp") ? $this->freeInTemp ?? $this->free : $this->free; }
        protected function isSameDisk(string $a, string $b): bool { return $this->isSame; } }');

    $log = new class implements Psr\Log\LoggerInterface { public array $warnings = []; public function warning($m, array $c = []) { $this->warnings[] = $m; } public function debug($m, array $c = []) {} public function info($m, array $c = []) {} public function error($m, array $c = []) {} };
    $temp = new class("$home/tmp") implements OCP\ITempManager { public function __construct(private string $f) {} public function getTemporaryFile(): string { return tempnam($this->f, 'm'); } public function getTempBaseDir(): string { return $this->f; } };
    $values = ['datadirectory' => "$home/data"];
    $config = new class($values) implements OCP\IConfig { public function __construct(public array $values) {} public function getSystemValue(string $k, $d = '') { return $this->values[$k] ?? $d; } public function getSystemValueString(string $k, string $d = ''): string { return $this->values[$k] ?? $d; } };
    $new = function (string $case, bool $isEmpty = true) use ($home, $port, $log, $temp, $config): TestModels {
        if ($isEmpty) { exec('rm -rf ' . escapeshellarg("$home/data") . '/*'); file_put_contents("$home/requests", ''); }
        $service = new TestModels(new StoredFolder("$home/data"), $log, $temp, $config); $service->address = "http://127.0.0.1:$port/$case"; return $service;
    };
    $load = function (TestModels $s, string $id = 'invented/small'): ?string { try { $s->downloadModel($id); return null; } catch (RuntimeException $e) { return $e->getMessage(); } };
    $reason = function (TestModels $s, string $id = 'invented/small'): ?array { try { $s->downloadModel($id); return null; } catch (OCA\Scribe\Service\ModelProblem $e) { return [$e->reason, $e->needed, $e->free]; } };
    $asked = fn (): array => array_map(fn (string $l): array => json_decode($l), file("$home/requests"));
    $left = fn (): array => array_values(array_diff(scandir("$home/tmp"), ['.', '..']));

    $s = $new('fine'); $told = [];
    $s->downloadModel('invented/all', function (array $p) use (&$told) { $told[] = $p['progress']; });
    check('300 MB are loaded', 'available', $s->getModelStatus('invented/all')['status']);
    check('… and are the right ones', $models['invented/all']['onnx/large.onnx_data']['sha256'], hash_file('sha256', "$home/data/models/invented-all/onnx/large.onnx_data"));
    $sorted = $told; sort($sorted);
    check('… with a progress that only grows, up to 100', [true, 100], [$told === $sorted, (int)end($told)]);
    check('… and nothing in the temporary folder stays', [], $left());
    check('… and no warning', [], $log->warnings);
    file_put_contents("$home/requests", '');
    check('once more: nothing is loaded again', [null, []], [$load($s, 'invented/all'), $asked()]);
    $out = fopen("$home/tmp/out", 'w'); $sent = $s->serveModelFile('invented/all', 'onnx/large.onnx_data'); 
    check('it is sent as a stream', [300_000_000, '300000000'], [$sent->send($out), $sent->headers['Content-Length']]);
    fclose($out); unlink("$home/tmp/out");
    $peak = memory_get_peak_usage(true) / 1e6;
    check('… all of it with less than 16 MB of memory', true, $peak < 16);

    $file = "$home/data/models/invented-small/onnx/small.onnx"; $right = $models['invented/small']['onnx/small.onnx']['sha256'];
    $isRight = function () use ($file, $right): bool { clearstatcache(); return is_file($file) && hash_file('sha256', $file) === $right; };
    $ranges = fn (): array => array_column(array_values(array_filter($asked(), fn (array $r): bool => $r[1] === 'onnx/small.onnx')), 2);
    check('a redirect', [null, true], [$load($new('moved')), $isRight()]);
    check('a connection that breaks twice goes on where it was', [null, true, [null, 'bytes=1000000-', 'bytes=2000000-']], [$load($new('breaks')), $isRight(), $ranges()]);
    check('a server that only sends all of it', [null, true, [null, 'bytes=1000000-']], [$load($new('forgets')), $isRight(), $ranges()]);
    check('another part than the one asked for is not taken', 'config.json: the server has sent another part', $load($new('other')));
    check('pieces that do not fit: once more from the beginning', [null, true, [null, 'bytes=1500000-', null]], [$load($new('spoiled')), $isRight(), $ranges()]);
    check('a busy server is asked again, and its page is no file', [null, true], [$load($new('busy')), $isRight()]);
    check('a connection that always breaks after 400 KB arrives all the same', [null, true, 8], [$load($s = $new('drips')), $isRight(), count($ranges())]);
    check('… without waiting longer and longer', [1], array_values(array_unique($s->pauses)));
    $problem = $load($new('stuck')); $begun = $left();
    check('nothing comes any more: an end after four more tries, and what has come stays', [true, 5, 1, 1_000_000], [$problem !== null, count($ranges()), count($begun), filesize("$home/tmp/$begun[0]")]);
    check('… its name tells nobody what it is', false, str_contains($begun[0], $right));
    file_put_contents("$home/requests", '');
    check('… and the next load goes on there', [null, true, ['bytes=1000000-'], []], [$load($new('fine', false)), $isRight(), $ranges(), $left()]);
    $load($new('stuck')); file_put_contents("$home/tmp/" . $left()[0], str_repeat('x', 1_000_000));
    check('… or begins anew if something else is in it', [null, true, []], [$load($new('fine', false)), $isRight(), $left()]);
    $load($new('stuck')); file_put_contents("$home/tmp/" . $left()[0], implode('', iterator_to_array(content('onnx/small.onnx', 0, SIZES['onnx/small.onnx']), false))); file_put_contents("$home/requests", '');
    check('… and asks nobody if all of it is there', [null, true, [], []], [$load($new('fine', false)), $isRight(), $ranges(), $left()]);
    foreach (['gone' => ['config.json: the server answers with 404', 1], 'wrong' => ['config.json: is not the expected file', 1], 'never' => null] as $case => $expected) {
        $problem = $load($s = $new($case));
        $expected ? check("$case: an error, and nobody asks again", $expected, [$problem, count($asked())]) : check("$case: an end after five tries", [true, 5], [$problem !== null, count($asked())]);
        check("$case: nothing is stored, nothing is left", ['not_downloaded', 0, []], [$s->getModelStatus('invented/small')['files_present'] ? 'some' : 'not_downloaded', count(glob("$home/data/models/*/*")), $left()]);
    }
    check('more than expected is not taken', 'small.onnx: is larger than expected', $load($new('larger'), 'invented/larger'));

    $s = $new('fine'); $s->free = 200_000_000 + 6_000_000;
    check('not enough space: said before anything is loaded', [true, []], [str_starts_with((string)$load($s), 'Not enough space in '), $asked()]);
    $s->free = 200_000_000 + 6_010_000; check('… just enough', null, $load($s));
    $s = $new('fine'); $s->free = null; check('… a system that does not tell', null, $load($s));
    $config->values['objectstore'] = ['class' => 'S3']; $s = $new('fine'); $s->free = 0.0; $s->freeInTemp = 20_000_000 + 6_010_000;
    check('… object storage: only the temporary folder counts, where Nextcloud needs the file once more', null, $load($s));
    $s = $new('fine'); $s->freeInTemp = 20_000_000 + 5_000_000; check('… so it has to be there twice', ['space', 27, 25], $reason($s)); unset($config->values['objectstore']);
    $load($new('stuck')); $s = $new('fine', false); $s->isSame = false; $s->freeInTemp = 20_000_000 + 2_010_000;
    check('… and what has been loaded already needs no room any more', null, $load($s));

    check('… and the page gets to know how much is needed', ['space', 207, 206], $reason((function () use ($new) { $s = $new('fine'); $s->free = 206_000_000; return $s; })()));
    $s = $new('fine'); $s->isSame = false; $s->free = 200_000_000 + 3_010_000; $s->freeInTemp = 24_000_000;
    check('a small temporary folder of its own: only the largest file has to fit', null, $load($s));
    $s = $new('fine'); $s->isSame = false; $s->freeInTemp = 22_000_000;
    check('… not if it is too small for that', ['space', 24, 22], $reason($s));
    check('a system without disk_free_space()', 'null', shell_exec(PHP_BINARY . ' -d disable_functions=disk_free_space ' . escapeshellarg(__FILE__) . ' free-space 2>&1'));

    // Two at once: a proxy gives up after a minute, the page shows the button again
    $s = $new('fine'); $other = $new('fine', false); $seen = null;
    $s->downloadModel('invented/small', function () use (&$seen, $other, $reason) { $seen ??= [$other->getModelStatus('invented/small')['status'], $reason($other)[0]]; });
    check('a second load is refused while the first one is running, and the status says so', ['loading', 'loading'], $seen);
    check('… and afterwards it is there, and may be loaded again', ['available', null], [$other->getModelStatus('invented/small')['status'], $load($other)]);
    check('… also after a load that has failed', ['config.json: the server answers with 404', 'not_downloaded', null], [$load($new('gone')), $new('gone', false)->getModelStatus('invented/small')['status'], $load($new('fine', false))]);
    check('… and nothing in the temporary folder stays', [], $left());
    // Another web server of the same Nextcloud does not see that lock
    foreach (['is refused' => true, 'comes later' => false] as $how => $refuses) {
        $s = $new('fine'); $isDone = false;
        StoredFile::$before = function (string $path) use (&$isDone, $refuses) {
            if (!str_ends_with($path, 'small.onnx') || $isDone) return;
            $isDone = true; file_put_contents($path, implode('', iterator_to_array(content('onnx/small.onnx', 0, SIZES['onnx/small.onnx']), false)));
            if ($refuses) throw new Exception('locked');
        };
        check("the right file of somebody faster stays, own writing $how", [null, true], [$load($s), $isRight()]);
        StoredFile::$before = null;
    }

    $s = $new('fine'); StoredFile::$refuses = 500;
    check('a disk that is full while storing', ['config.json could not be stored: incomplete', 0, []], [$load($s), $s->getModelStatus('invented/small')['files_present'], $left()]);
    StoredFile::$refuses = 0; check('… and later it works', [null, true], [$load($s), $isRight()]);

    file_put_contents($file, substr(file_get_contents($file), 0, 1000)); file_put_contents("$home/requests", '');
    check('half a file from before counts as missing', 'partial', $s->getModelStatus('invented/small')['status']);
    check('… and only this one is loaded', [null, true, ['onnx/small.onnx']], [$load($s), $isRight(), array_column($asked(), 1)]);
    file_put_contents($file, str_repeat('x', SIZES['onnx/small.onnx']));
    check('a file of the same size with something else in it is replaced', [null, true], [$load($s), $isRight()]);

    file_put_contents("$home/data/models/invented-small/config.json", 'half');
    try { $s->serveModelFile('invented/small', 'config.json'); $answer = 'sent'; } catch (RuntimeException) { $answer = 'refused'; }
    check('half a file is not sent, browsers would keep it for a year', 'refused', $answer);

    // The better model may go again, Whisper not
    $better = OCA\Scribe\Service\ModelService::BETTER; $folder = "$home/data/models/" . str_replace('/', '-', $better);
    $real = new OCA\Scribe\Service\ModelService(new StoredFolder("$home/data"), $log, $temp, $config);
    mkdir($folder); file_put_contents("$folder/config.json", 'x');
    $real->removeModel($better); check('the better model is removed', false, is_dir($folder));
    $real->removeModel($better); check('… also if it is gone already', false, is_dir($folder));
    try { $real->removeModel('Xenova/whisper-base'); $answer = 'removed'; } catch (InvalidArgumentException) { $answer = 'refused'; }
    check('… but not Whisper', 'refused', $answer);

    // Server and browser have to know the same models, files and revisions
    $script = file_get_contents(REPO . '/src/utils/browserModels.js');
    foreach ((new ReflectionClassConstant(OCA\Scribe\Service\ModelService::class, 'MODELS'))->getValue() as $id => $model) {
        $part = substr($script, (int)strpos($script, "id: '$id'")); $part = substr($part, 0, (int)strpos($part, "    ],\n"));
        preg_match_all("~^        '([^']+)',$~m", $part, $names); preg_match('~megabytes: (\d+)~', $part, $size); $known = array_keys($model['files']); sort($known); sort($names[1]);
        check("$id: the same files in the browser", $known, $names[1]);
        check("$id: the size people read is right", true, abs((int)$size[1] - array_sum(array_column($model['files'], 'bytes')) / 1e6) < 1);
        if ($id === $better) check("$id: the same revision", true, str_contains($part, $model['revision']));
    }

    // What 1.3.0 has loaded stays. These are the files and checksums of that version.
    $whisper = (new ReflectionClassConstant(OCA\Scribe\Service\ModelService::class, 'MODELS'))->getValue()['Xenova/whisper-base'];
    check('Whisper: the same revision and files as in 1.3.0', ['64da57285918e20ea79ea5c88eed7197933abaa8', '70ff'], [$whisper['revision'], substr(hash('sha256', json_encode(array_column($whisper['files'], 'sha256'))), 0, 4)]);
    echo sprintf("(most memory: %.0f MB)\n", $peak);
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
