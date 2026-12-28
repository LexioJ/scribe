<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCA\Scribe\Db\CallDocument;
use OCA\Scribe\Db\CallDocumentMapper;
use OCA\Scribe\Db\CallNotesMapper;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\DB\Exception;
use OCP\Files\File;
use OCP\Files\IRootFolder;
use OCP\IUserManager;
use OCP\Share\IManager;
use OCP\Share\IShare;
use Psr\Log\LoggerInterface;

/**
 * Which documents belong to the calls of a conversation: transcripts, and minutes made from them.
 *
 * Only that is stored: no content, and nobody who took part. Who may see a document is
 * looked up every time. In the chat it is there for everybody in the conversation,
 * otherwise only for whoever made it.
 */
class CallDocumentsService {
    /** So many calls are shown at a time */
    private const PAGE = 10;
    /** Looking for them ends after so many, in case nearly all are hidden from this user */
    private const MAX_LOOKS = 50;
    /** The IDs stand in the page, which should not grow without end */
    private const MAX_OWN = 1000;

    public function __construct(
        private CallDocumentMapper $mapper,
        private CallNotesMapper $notes,
        private TalkRooms $rooms,
        private IRootFolder $rootFolder,
        private IManager $shares,
        private IUserManager $users,
        private ITimeFactory $time,
        private LoggerInterface $logger,
    ) {}

    /**
     * Somebody writes down a call. Told at the start and every 30 seconds, so its length is
     * right even after a crash.
     *
     * @param bool $isNew otherwise nothing is added: the conversation may be deleted by now
     */
    public function remember(string $token, string $userId, int $fileId, int $started, bool $isNew): void {
        $now = $this->time->getTime();
        $document = $this->mapper->findTranscript($token, $userId, $fileId);
        if ($document !== null) {
            $document->setEnded($now);
            $this->mapper->update($document);
        } elseif ($isNew) {
            $this->add($token, $userId, $fileId, $fileId, $started, $now);
        }
    }

    /** Nothing was said, so there is no transcript */
    public function forget(string $token, string $userId, int $fileId): void {
        $document = $this->mapper->findTranscript($token, $userId, $fileId);
        if ($document !== null) {
            $this->mapper->delete($document);
        }
    }

    /**
     * Minutes were made. They must not fail because of this.
     *
     * @return array{token: string, name: string}|null the conversation, null if they do not
     *   belong to a call or the user has left
     */
    public function addMinutes(string $userId, int $transcriptId, int $fileId): ?array {
        try {
            $transcript = $this->mapper->findOwnTranscript($userId, $transcriptId);
            if ($transcript === null) {
                return null;
            }
            $token = $transcript->getToken();
            $this->add($token, $userId, $fileId, $transcriptId, $transcript->getStarted(), $transcript->getEnded());
            $name = $this->rooms->nameOf($token, $userId);
            return $name === null ? null : ['token' => $token, 'name' => $name];
        } catch (\Throwable $e) {
            $this->logger->warning('[Scribe] Could not assign minutes to a call: ' . Failure::describe($e));
            return null;
        }
    }

    /**
     * What this user may see of the calls in a conversation, the latest one first. Those
     * without any document for this user are left out.
     *
     * @param int $offset where to go on, 0 or the last `next`
     * @return array{transcripts: list<array>, next: int|null} next: null if there are no more
     */
    public function list(string $token, string $userId, int $offset = 0): array {
        $shown = [];
        $ids = $this->mapper->findCalls($token, self::MAX_LOOKS + 1, $offset);
        if ($ids === [] || $this->rooms->roleOf($token, $userId) === null) {
            return ['transcripts' => [], 'next' => null];
        }
        $running = $this->findRunning($token);
        $looks = 0;
        foreach (array_chunk(array_slice($ids, 0, self::MAX_LOOKS), self::PAGE) as $chunk) {
            $documents = $this->findDocuments($token, $chunk);
            foreach ($chunk as $id) {
                if (count($shown) === self::PAGE) {
                    break 2;
                }
                $looks++;
                $call = $this->describeCall($documents[$id], $userId, in_array($id, $running, true));
                if ($call !== null) {
                    $shown[] = $call;
                }
            }
        }
        return ['transcripts' => $shown, 'next' => $looks < count($ids) ? $offset + $looks : null];
    }

    /**
     * Which transcripts of this user come from calls, for Scribe's own page
     *
     * @return list<int> the file IDs, the latest call first
     */
    public function ownTranscripts(string $userId): array {
        return $this->mapper->findOwnTranscripts($userId, self::MAX_OWN);
    }

    /** @param list<int> $fileIds those that still exist somewhere are kept */
    public function forgetFiles(array $fileIds): void {
        $this->mapper->deleteGone($fileIds);
    }

    public function forgetConversation(string $token): void {
        $this->mapper->deleteByToken($token);
    }

    public function deleteAllOf(string $userId): void {
        $this->mapper->deleteByUser($userId);
    }

    private function add(string $token, string $userId, int $fileId, int $transcriptId, int $started, int $ended): void {
        $document = new CallDocument();
        $document->setToken($token);
        $document->setUserId($userId);
        $document->setFileId($fileId);
        $document->setTranscriptId($transcriptId);
        $document->setStarted($started);
        $document->setEnded($ended);
        try {
            $this->mapper->insert($document);
        } catch (Exception $e) {
            // The same request twice, or the document belongs to somebody else already
            if ($e->getReason() !== Exception::REASON_UNIQUE_CONSTRAINT_VIOLATION) {
                throw $e;
            }
        }
    }

    /**
     * @param list<int> $ids of the calls
     * @return array<int, list<CallDocument>> by call
     */
    private function findDocuments(string $token, array $ids): array {
        $documents = array_fill_keys($ids, []);
        foreach ($this->mapper->findByCalls($token, $ids) as $document) {
            $documents[$document->getTranscriptId()][] = $document;
        }
        return $documents;
    }

    /** @return list<int> the transcripts that are being written right now */
    private function findRunning(string $token): array {
        $now = $this->time->getTime();
        $running = [];
        foreach ($this->notes->findByToken($token) as $notes) {
            if ($notes->isRunning($now)) {
                $running[] = $notes->getFileId();
            }
        }
        return $running;
    }

    /** @param list<CallDocument> $documents the transcript first, unless it was deleted */
    private function describeCall(array $documents, string $userId, bool $isRunning): ?array {
        $shown = array_values(array_filter(array_map(fn (CallDocument $document): ?array => $this->describe($document, $userId), $documents)));
        if ($shown === []) {
            return null;
        }
        $first = $documents[0];
        $author = $first->getUserId();
        return [
            'id' => $first->getTranscriptId(),
            'title' => $shown[0]['title'],
            'started' => $first->getStarted(),
            'seconds' => max(0, $first->getEnded() - $first->getStarted()),
            'isRunning' => $isRunning,
            'by' => $author === $userId ? null : $this->users->getDisplayName($author) ?? $author,
            'documents' => $shown,
        ];
    }

    /** @return array|null null if there is no such file (any more), or if it is none of their business */
    private function describe(CallDocument $document, string $userId): ?array {
        $isOwn = $document->getUserId() === $userId;
        try {
            $home = $this->rootFolder->getUserFolder($document->getUserId());
            $file = $home->getFirstNodeById($document->getFileId());
            if (!$file instanceof File) {
                return null; // deleted, or in the trash
            }
            $isInChat = $this->isInChat($document, $file);
            if (!$isOwn && !$isInChat) {
                return null;
            }
            return [
                'fileId' => $document->getFileId(),
                'kind' => $document->isTranscript() ? 'transcript' : 'minutes',
                'title' => pathinfo($file->getName(), PATHINFO_FILENAME),
                'isInChat' => $isInChat,
                'isOwn' => $isOwn,
            ] + ($isOwn ? ['path' => ltrim((string)$home->getRelativePath($file->getPath()), '/')] : []);
        } catch (\Exception $e) {
            // One document that cannot be read must not hide the others
            $this->logger->debug('[Scribe] Could not look at a document of a call: ' . Failure::describe($e));
            return null;
        }
    }

    private function isInChat(CallDocument $document, File $file): bool {
        foreach ($this->shares->getSharesBy($document->getUserId(), IShare::TYPE_ROOM, $file, true, -1) as $share) {
            if ($share->getSharedWith() === $document->getToken()) {
                return true;
            }
        }
        return false;
    }
}
