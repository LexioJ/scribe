<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCA\Scribe\Db\Sound;
use OCA\Scribe\Db\SoundMapper;
use OCP\DB\Exception;
use OCP\Files\File;
use OCP\Files\Folder;
use OCP\Files\IRootFolder;
use Psr\Log\LoggerInterface;

/**
 * Which sound recordings in Files belong to a transcript, whatever both are called and wherever they lie.
 *
 * Only that is stored. Nobody gets to see a sound because of it: everybody is told only about those they can read
 * themselves, so whoever got only the text does not even know that there is one.
 */
class SoundsService {
    public function __construct(
        private SoundMapper $mapper,
        private IRootFolder $rootFolder,
        private LoggerInterface $logger,
    ) {}

    /**
     * guesses: nobody knows of a sound, as with transcripts made before Scribe 1.5, but some with the same name lie beside
     * the text. They may be other recordings, so the browser compares when they were stored, see findSoundOf().
     *
     * hasNone: there is certainly none. Not for somebody else's transcript: whoever got only the text is not told about its sound,
     * and must not read that there is none either.
     *
     * @return array{sounds: list<array>, guesses: list<array>, hasNone: bool}|null null if this user has no such file
     */
    public function list(string $userId, int $textId): ?array {
        $home = $this->rootFolder->getUserFolder($userId);
        $text = $home->getFirstNodeById($textId);
        if (!$text instanceof File) {
            return null;
        }
        $entries = $this->mapper->findByText($textId);
        $sounds = [];
        foreach ($entries as $entry) {
            $sound = $home->getFirstNodeById($entry->getSoundId());
            if ($this->isSound($sound) && $sound->isReadable() && Shares::mayDownload($sound)) {
                $isOwn = $entry->getUserId() === $userId && $entry->getKind() === Sound::RECORDED;
                $sounds[] = $this->describe($home, $sound, $entry->getKind() === Sound::IMPORTED, $isOwn, $isOwn && !$this->hasOtherText($home, $entry));
            }
        }
        $guesses = $entries === [] ? $this->guess($home, $text, $userId) : [];
        return ['sounds' => $sounds, 'guesses' => $guesses, 'hasNone' => $entries === [] && $guesses === [] && $text->getOwner()?->getUID() === $userId];
    }

    /** @return bool false if one of them is not there, or not what it should be */
    public function link(string $userId, int $textId, int $soundId, int $kind): bool {
        $home = $this->rootFolder->getUserFolder($userId);
        $text = $home->getFirstNodeById($textId);
        $sound = $home->getFirstNodeById($soundId);
        if (!$text instanceof File || $text->getMimeType() !== 'text/markdown' || !$text->isUpdateable() || !$this->isSound($sound) || !$sound->isReadable()) {
            return false;
        }
        $this->add($userId, $textId, $soundId, $kind);
        return true;
    }

    /** The more accurate text became a second file: it comes from the same sound. That file must not fail because of this. */
    public function copy(int $textId, int $newTextId): void {
        try {
            foreach ($this->mapper->findByText($textId) as $entry) {
                $this->add($entry->getUserId(), $newTextId, $entry->getSoundId(), $entry->getKind());
            }
        } catch (\Throwable $e) {
            $this->logger->warning('[Scribe] Could not assign the sound to a second transcript: ' . Failure::describe($e));
        }
    }

    /** @param list<int> $fileIds those that still exist somewhere are kept */
    public function forgetFiles(array $fileIds): void {
        $this->mapper->deleteGone($fileIds);
    }

    public function deleteAllOf(string $userId): void {
        $this->mapper->deleteByUser($userId);
    }

    private function add(string $userId, int $textId, int $soundId, int $kind): void {
        $entry = new Sound();
        $entry->setUserId($userId);
        $entry->setTextId($textId);
        $entry->setSoundId($soundId);
        $entry->setKind($kind);
        try {
            $this->mapper->insert($entry);
        } catch (Exception $e) {
            // It is known already
            if ($e->getReason() !== Exception::REASON_UNIQUE_CONSTRAINT_VIOLATION) {
                throw $e;
            }
        }
    }

    /**
     * @return list<array> with the same name or a number behind it: text and sound got their numbers one by one. None if there
     *   are several transcripts of that name, because nobody knows whose sound it is.
     */
    private function guess(Folder $home, File $text, string $userId): array {
        $withoutNumber = fn (string $name): string => (string)preg_replace('/ \(\d+\)$/', '', pathinfo($name, PATHINFO_FILENAME));
        $wanted = $withoutNumber($text->getName());
        $sounds = [];
        foreach ($text->getParent()->getDirectoryListing() as $sound) {
            if ($withoutNumber($sound->getName()) !== $wanted) {
                continue;
            }
            if (str_ends_with($sound->getName(), '.md') && $sound->getId() !== $text->getId()) {
                return [];
            }
            if (!str_ends_with($sound->getName(), '.webm') || !$this->isSound($sound)) {
                continue;
            }
            // Not that of somebody else, or of another transcript, also if that one has another name by now
            if ($sound->getOwner()?->getUID() === $userId && $this->mapper->findBySound($sound->getId()) === []) {
                $sounds[] = $this->describe($home, $sound, false, false, false) + ['modified' => $sound->getMTime()];
            }
        }
        return $sounds;
    }

    /** @return array{fileId: int, path: string, isImport: bool, mayRename: bool, mayDelete: bool} */
    private function describe(Folder $home, File $sound, bool $isImport, bool $isOwn, bool $isOnlyHere): array {
        return [
            'fileId' => $sound->getId(),
            'path' => ltrim((string)$home->getRelativePath($sound->getPath()), '/'),
            'isImport' => $isImport,
            'mayRename' => $isOwn && $sound->isUpdateable(),
            'mayDelete' => $isOwn && $isOnlyHere && $sound->isDeletable(),
        ];
    }

    /** Files in the trash do not count */
    private function hasOtherText(Folder $home, Sound $entry): bool {
        foreach ($this->mapper->findBySound($entry->getSoundId()) as $other) {
            if ($other->getTextId() !== $entry->getTextId() && $home->getFirstNodeById($other->getTextId()) !== null) {
                return true;
            }
        }
        return false;
    }

    /** @phpstan-assert-if-true File $node */
    private function isSound(mixed $node): bool {
        return $node instanceof File && preg_match('#^(audio|video)/#', $node->getMimeType()) === 1;
    }
}
