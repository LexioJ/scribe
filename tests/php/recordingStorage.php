<?php
// Run with: php tests/php/recordingStorage.php    Sound that the disk refuses to delete does not go unnoticed
declare(strict_types=1);
namespace OCP { interface IConfig {} }
namespace OCP\Files { interface IAppData {} class NotFoundException extends \Exception {} }
namespace OCP\Files\SimpleFS { interface ISimpleFolder {} }
namespace {
    require __DIR__ . '/stubs/nextcloud.php';
    require REPO . '/lib/Service/RecordingStorage.php';

    $log = new class implements Psr\Log\LoggerInterface { public array $lines = []; public function error($m, array $c = []) { $this->lines[] = $m; } public function warning($m, array $c = []) {} public function debug($m, array $c = []) {} };
    $files = new class implements OCP\Files\IAppData, OCP\Files\IRootFolder {
        public array $folders = ['recordings/1' => true, 'recordings/2' => false]; // whether it can be deleted
        public function getUserFolder(string $user) {}
        /** The disk itself. As in Nextcloud, getFolder() still finds what is gone. */
        public function get(string $path): object { if (!isset($this->folders[substr($path, strlen('appdata_x/scribe/'))])) throw new OCP\Files\NotFoundException(); return new class($this, substr($path, strlen('appdata_x/scribe/'))) { public function __construct(private $files, private string $path) {} public function getStorage() { return $this; } public function getInternalPath(): string { return $this->path; } public function file_exists(string $path): bool { return isset($this->files->folders[$path]); } }; }
        private array $known = [];
        public function getFolder(string $path): object {
            if (!isset($this->folders[$path]) && !isset($this->known[$path])) throw new OCP\Files\NotFoundException();
            $this->known[$path] = true;
            return new class($this, $path) implements OCP\Files\SimpleFS\ISimpleFolder { public function __construct(private $files, private string $path) {} public function delete(): void { if ($this->files->folders[$this->path]) unset($this->files->folders[$this->path]); } };
        }
    };
    $storage = new OCA\Scribe\Service\RecordingStorage($files, $files, new class implements OCP\IConfig { public function getSystemValueString(string $key): string { return 'x'; } }, $log);
    $storage->delete(1);
    $storage->delete(3);
    check('deleted, or never there: nothing to say', [['recordings/2'], []], [array_keys($files->folders), $log->lines]);
    $storage->delete(1);
    check('deleted by somebody else meanwhile, and Nextcloud still remembers it', [], $log->lines);
    $storage->delete(2);
    check('still there: one line, and nothing breaks off', [1, true], [count($log->lines), str_contains($log->lines[0], 'recording 2')]);
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
