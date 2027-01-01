<?php
// Run with: php tests/php/minutesController.php    Minutes are made once, also if the answer about them got lost
declare(strict_types=1);
namespace OCP { interface IRequest {} }
namespace OCP\AppFramework { class Controller { public function __construct(string $app, \OCP\IRequest $request) {} } }
namespace OCP\AppFramework\Http { class JSONResponse { public function __construct(public ?array $data, public int $status = 200) {} } }
namespace OCP\AppFramework\Http\Attribute { #[\Attribute] class NoAdminRequired {} }
namespace OCP\Files { interface Node {} interface File extends Node {} interface Folder extends Node {} interface IRootFolder {} class NotFoundException extends \Exception {} class NotPermittedException extends \Exception {} class InvalidPathException extends \Exception {} }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace OCA\Scribe\Service {
    class TemplateService {
        public function fill(string $id, array $values): string { return uniqid() . '|' . implode(',', $values); } // never the same file
    }
    class ConfigService { public array $last = []; public function rememberMinutes(string $user, string $attempt, int $id): void { $this->last[$user] = [$attempt, $id]; } public function minutesOf(string $user, string $attempt): int { return ($this->last[$user][0] ?? '') === $attempt ? $this->last[$user][1] : 0; } }
    class CallDocumentsService { public array $added = []; public function addMinutes(string $user, int $transcript, int $file): ?array { $this->added[] = $file; return null; } }
}
namespace {
    class FakeFile implements OCP\Files\File {
        public function __construct(public FakeFolder $folder, public string $name, public string $content, public int $id) {}
        public function getId(): int { return $this->id; } public function getName(): string { return $this->name; } public function getPath(): string { return "/anna/files/Scribe/$this->name"; }
        public function getContent(): string { return $this->content; } public function getParent(): FakeFolder { return $this->folder; }
    }
    class FakeFolder implements OCP\Files\Folder {
        public array $files = [];
        public function nodeExists(string $name): bool { return isset($this->files[$name]); } public function get(string $name): FakeFile { return $this->files[$name]; }
        public function newFile(string $name, string $content): FakeFile { return $this->files[$name] = new FakeFile($this, $name, $content, 10 + count($this->files)); }
        public function getNonExistingName(string $name): string { for ($i = 1, $now = $name; isset($this->files[$now]); $now = str_replace('.docx', ' (' . ++$i . ').docx', $name)); return $now; }
    }
    require __DIR__ . '/../../lib/Controller/MinutesController.php';
    $folder = new FakeFolder(); $transcript = new FakeFile($folder, 'Jour fixe.md', '', 7);
    $root = new class($transcript) implements OCP\Files\IRootFolder { public function __construct(private $file) {} public function getUserFolder(string $user) { return $this; } public function getFirstNodeById(int $id) { if ($id === 7) return $this->file; foreach ($this->file->folder->files as $file) if ($file->id === $id) return $file; return null; } public function getRelativePath(string $path): string { return substr($path, 11); } };
    $config = new OCA\Scribe\Service\ConfigService();
    $make = fn (string $text, string $attempt, string $user = 'anna'): array => (new OCA\Scribe\Controller\MinutesController(new class implements OCP\IRequest {}, new OCA\Scribe\Service\TemplateService(), new OCA\Scribe\Service\CallDocumentsService(), $root, $config, $user))->create(7, 't', 'Protokoll', ['Beschlüsse' => $text], $attempt)->data;
    $failed = 0;
    $check = function (string $what, $expected, $actual) use (&$failed) { $ok = $expected === $actual; echo $ok ? 'ok   ' : 'FAIL ', $what, $ok ? '' : ': ' . json_encode($actual, JSON_UNESCAPED_UNICODE), "\n"; $failed += $ok ? 0 : 1; };

    [$one, $two] = [str_repeat('a1', 10), str_repeat('b2', 10)];
    $check('the first one', 'Protokoll.docx', $make('Saal', $one)['name']);
    $check('the answer got lost, and somebody presses the button again: the same one', ['Protokoll.docx', 1], [$make('Saal', $one)['name'], count($folder->files)]);
    $check('another try with the very same words, or of somebody else: a document of its own', ['Protokoll (2).docx', 'Protokoll (3).docx'], [$make('Saal', $two)['name'], $make('Saal', $two, 'ben')['name']]);
    unset($folder->files['Protokoll (2).docx']);
    $check('it was deleted in the meantime: made anew', 'Protokoll (2).docx', $make('Saal', $two)['name']);
    $check('a page from before the update', ['Protokoll (4).docx', 'Protokoll (5).docx'], [$make('Saal', '')['name'], $make('Saal', '')['name']]);
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
