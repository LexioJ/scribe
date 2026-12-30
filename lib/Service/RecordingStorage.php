<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCP\Files\File;
use OCP\Files\IAppData;
use OCP\Files\IRootFolder;
use OCP\Files\NotFoundException;
use OCP\Files\SimpleFS\ISimpleFolder;
use OCP\IConfig;
use Psr\Log\LoggerInterface;

/**
 * Sound and results between recording and finished transcript. They live in the
 * internal app storage, never in the user's files.
 */
class RecordingStorage {
    private const FOLDER = 'recordings';
    private const TESTS = 'tests';
    private const AUDIO = 'recording.webm';
    private const RESULT = 'result.md';

    public function __construct(
        private IAppData $appData,
        private IRootFolder $rootFolder,
        private IConfig $config,
        private LoggerInterface $logger,
    ) {}

    public function addChunk(int $id, int $number, string $data): void {
        $folder = $this->folder($id, true);
        $name = $this->chunkName($number);
        // The browser repeats a chunk if it did not get an answer
        if ($folder->fileExists($name)) {
            $folder->getFile($name)->putContent($data);
        } else {
            $folder->newFile($name, $data);
        }
    }

    /** Use a recording that already exists as a file */
    public function copy(int $id, File $source): void {
        $sound = $source->fopen('r');
        if (!is_resource($sound)) {
            throw new NotFoundException();
        }
        $this->folder($id, true)->newFile(self::AUDIO, $sound);
    }

    /**
     * Join the chunks. They are pieces of one WebM file, so one missing in the
     * middle makes the rest useless.
     *
     * @return bool false if chunks are missing
     */
    public function join(int $id, int $count): bool {
        try {
            $folder = $this->folder($id);
        } catch (NotFoundException) {
            return false;
        }
        if ($folder->fileExists(self::AUDIO)) {
            return true;
        }
        for ($i = 0; $i < $count; $i++) {
            if (!$folder->fileExists($this->chunkName($i))) {
                return false;
            }
        }
        $all = fopen('php://temp', 'w+b');
        for ($i = 0; $i < $count; $i++) {
            fwrite($all, $folder->getFile($this->chunkName($i))->getContent());
        }
        rewind($all);
        $folder->newFile(self::AUDIO, $all);
        for ($i = 0; $i < $count; $i++) {
            $folder->getFile($this->chunkName($i))->delete();
        }
        return $count > 0;
    }

    /** The sound as a regular file, as AI apps expect it */
    public function audio(int $id): File {
        $this->folder($id)->getFile(self::AUDIO);
        return $this->regularFile(self::FOLDER, (string)$id, self::AUDIO);
    }

    private function path(string ...$path): string {
        return implode('/', ['appdata_' . $this->config->getSystemValueString('instanceid'), 'scribe', ...$path]);
    }

    private function regularFile(string ...$path): File {
        $file = $this->rootFolder->get($this->path(...$path));
        if (!$file instanceof File) {
            throw new NotFoundException();
        }
        return $file;
    }

    /**
     * AI apps only take regular files.
     *
     * @template T
     * @param callable(File): T $use
     * @return T
     */
    public function withTestSound(string $sound, callable $use): mixed {
        $name = uniqid('check-') . '.wav';
        try {
            $folder = $this->appData->getFolder(self::TESTS);
        } catch (NotFoundException) {
            $folder = $this->appData->newFolder(self::TESTS);
        }
        $file = $folder->newFile($name, $sound);
        try {
            return $use($this->regularFile(self::TESTS, $name));
        } finally {
            $file->delete();
        }
    }

    /** Keep the finished text and drop the sound */
    public function finish(int $id, string $result): void {
        $folder = $this->folder($id);
        $folder->newFile(self::RESULT, $result);
        $folder->getFile(self::AUDIO)->delete();
    }

    public function result(int $id): string {
        return $this->folder($id)->getFile(self::RESULT)->getContent();
    }

    public function delete(int $id): void {
        try {
            $folder = $this->folder($id);
            // Nextcloud says nothing if the disk refuses it, and remembers folders that are gone. Only the storage knows.
            $node = $this->rootFolder->get($this->path(self::FOLDER, (string)$id));
        } catch (NotFoundException) {
            return; // Nothing was stored, or somebody has deleted it meanwhile
        }
        [$storage, $place] = [$node->getStorage(), $node->getInternalPath()];
        $folder->delete();
        if ($storage->file_exists($place)) {
            $this->logger->error("[Scribe] Could not delete the sound of recording $id from the app storage. Does the web server own all files there?");
        }
    }

    private function folder(int $id, bool $create = false): ISimpleFolder {
        $path = self::FOLDER . '/' . $id;
        try {
            return $this->appData->getFolder($path);
        } catch (NotFoundException $e) {
            if (!$create) {
                throw $e;
            }
        }
        try {
            $this->appData->getFolder(self::FOLDER);
        } catch (NotFoundException) {
            $this->appData->newFolder(self::FOLDER);
        }
        return $this->appData->newFolder($path);
    }

    private function chunkName(int $number): string {
        // Not ".part": Nextcloud always claims that such files exist
        return sprintf('%06d.chunk', $number);
    }
}
