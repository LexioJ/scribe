<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCA\Scribe\Db\CallNotes;
use OCA\Scribe\Db\CallNotesMapper;
use OCP\AppFramework\Db\DoesNotExistException;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\Constants;
use OCP\DB\Exception;
use OCP\Files\File;
use OCP\Files\IRootFolder;
use OCP\Files\NotPermittedException;
use OCP\IUserManager;
use OCP\Share\Exceptions\ShareNotFound;
use OCP\Share\IManager;
use OCP\Share\IShare;
use Psr\Log\LoggerInterface;

/**
 * Lets others work on the notes of a call, if whoever started the transcript wants that.
 *
 * What was accepted stands in the shared document. Here is only what does not belong
 * there, see NotesState. The browsers know the rules; the server sees to it that only
 * the right people take part, and that only one of two simultaneous changes counts.
 */
class CallNotesService {
    /** Together with the interval of the background job this is less than a day */
    private const KEEP_SECONDS = 23 * 3600;

    public function __construct(
        private CallNotesMapper $mapper,
        private TalkRooms $rooms,
        private IRootFolder $rootFolder,
        private IManager $shares,
        private IUserManager $users,
        private CallDocumentsService $documents,
        private ITimeFactory $time,
        private LoggerInterface $logger,
    ) {}

    /**
     * The browser tells this at the start, whenever something changes, and every 30 seconds.
     *
     * @param int $elapsed seconds since the transcript began; clocks of browsers may be wrong
     * @return array{id: int, state: array|null} state: what the others have done, when the
     *   invitation is taken back. It is deleted here.
     * @throws DoesNotExistException if this user cannot do that here
     */
    public function announce(string $token, string $userId, int $fileId, int $elapsed, string $audience, bool $isFinished): array {
        $notes = $this->findOwn($token, $userId, $fileId);
        $size = array_search($audience, CallNotes::AUDIENCES, true);
        // Everything else must stay possible, also for somebody who is no moderator any more
        $isInviting = $notes === null || $size > array_search($notes->getAudience(), CallNotes::AUDIENCES, true);
        if ($size === false || ($isInviting && !$this->mayWrite($token, $userId, $fileId))) {
            throw new DoesNotExistException('No such transcript');
        }
        $now = $this->time->getTime();
        $isNew = $notes === null;
        $this->documents->remember($token, $userId, $fileId, $now - max(0, $elapsed), $isNew);
        $notes ??= new CallNotes();
        $notes->setAudience($audience);
        $notes->setStarted($now - max(0, $elapsed));
        $notes->setUpdated($now);
        $notes->setEnded($isFinished ? $notes->getEnded() ?? $now : null);
        if (!$isNew) {
            $this->mapper->update($notes);
            return ['id' => $notes->getId(), 'state' => $this->withdraw($notes->getId())];
        }
        $notes->setToken($token);
        $notes->setUserId($userId);
        $notes->setFileId($fileId);
        $notes->setCreated($now);
        try {
            return ['id' => $this->mapper->insert($notes)->getId(), 'state' => null];
        } catch (Exception $e) {
            if ($e->getReason() !== Exception::REASON_UNIQUE_CONSTRAINT_VIOLATION) {
                throw $e;
            }
            // The first request took so long that the browser has sent it again
            return $this->announce($token, $userId, $fileId, $elapsed, $audience, $isFinished);
        }
    }

    /**
     * What somebody in a call should know: whether another person is writing it down.
     *
     * @return array{id: int|null, by: string, canJoin: bool}|null
     */
    public function findRunning(string $token, string $userId): ?array {
        $now = $this->time->getTime();
        $running = array_filter(
            $this->mapper->findByToken($token),
            fn (CallNotes $notes): bool => $notes->getUserId() !== $userId && $notes->isRunning($now),
        );
        foreach ($running as $notes) {
            if ($this->isInvited($notes, $userId)) {
                return ['id' => $notes->getId(), 'by' => $this->nameOf($notes->getUserId()), 'canJoin' => true];
            }
        }
        // Others could start a second one
        return $running && $this->rooms->roleOf($token, $userId) === TalkRooms::MODERATOR
            ? ['id' => null, 'by' => $this->nameOf(reset($running)->getUserId()), 'canJoin' => false]
            : null;
    }

    /** Also after the end of the transcript */
    public function isHelping(string $token, string $userId): bool {
        foreach ($this->mapper->findByToken($token) as $notes) {
            if ($this->isHelper($notes, $userId)) {
                return true;
            }
        }
        return false;
    }

    /** @throws DoesNotExistException also if this user may not know about it */
    public function read(int $id, string $userId): CallNotes {
        $notes = $this->mapper->find($id);
        if ($notes->getUserId() !== $userId && !$this->isHelper($notes, $userId)) {
            throw new DoesNotExistException('No such notes');
        }
        return $notes;
    }

    /**
     * @param int $version on which the change is based
     * @param array $state see NotesState
     * @return bool false if somebody was faster
     * @throws DoesNotExistException
     */
    public function write(int $id, string $userId, int $version, #[\SensitiveParameter] array $state): bool {
        $notes = $this->read($id, $userId);
        if ($notes->getAudience() === CallNotes::NOBODY) {
            throw new DoesNotExistException('These notes stay in the browser');
        }
        return $notes->getVersion() === $version
            && $this->mapper->swap($notes, 'state', json_encode($state, JSON_THROW_ON_ERROR));
    }

    /**
     * Somebody opens the notes and wants to work on them. Only while the transcript is
     * running: whoever has joined by then can go on after the end.
     *
     * @return array{fileId: int, title: string, elapsed: int}
     * @throws DoesNotExistException
     * @throws NotPermittedException if they cannot be allowed to edit the document
     */
    public function join(int $id, string $userId): array {
        $notes = $this->mapper->find($id);
        $file = $this->isInvited($notes, $userId) && $notes->isRunning($this->time->getTime())
            ? $this->findTranscript($notes->getUserId(), $notes->getFileId())
            : null;
        if ($file === null) {
            throw new DoesNotExistException('No such notes');
        }
        $share = $this->canEdit($userId, $file->getId()) ? null : $this->letEdit($notes, $userId, $file);
        try {
            $this->remember($id, $userId, $share);
        } catch (DoesNotExistException $e) {
            if ($share !== null) {
                $this->shares->deleteShare($share);
            }
            throw $e;
        }
        return [
            'fileId' => $file->getId(),
            'title' => pathinfo($file->getName(), PATHINFO_FILENAME),
            'elapsed' => $this->time->getTime() - $notes->getStarted(),
        ];
    }

    /** Nothing was said, so there is no transcript */
    public function remove(string $token, string $userId, int $fileId): void {
        $notes = $this->findOwn($token, $userId, $fileId);
        if ($notes !== null) {
            $this->mapper->delete($notes);
        }
        $this->documents->forget($token, $userId, $fileId);
    }

    public function deleteAllOf(string $userId): void {
        array_map($this->mapper->delete(...), $this->mapper->findByUser($userId));
    }

    /** The document stays, and so does who can edit it */
    public function cleanUp(): void {
        $this->mapper->deleteCreatedBefore($this->time->getTime() - self::KEEP_SECONDS);
    }

    private function findOwn(string $token, string $userId, int $fileId): ?CallNotes {
        foreach ($this->mapper->findByToken($token) as $notes) {
            if ($notes->getUserId() === $userId && $notes->getFileId() === $fileId) {
                return $notes;
            }
        }
        return null;
    }

    private function mayWrite(string $token, string $userId, int $fileId): bool {
        return $this->rooms->roleOf($token, $userId) === TalkRooms::MODERATOR
            && $this->findTranscript($userId, $fileId) !== null;
    }

    private function isInvited(CallNotes $notes, string $userId): bool {
        return match ($notes->getAudience()) {
            CallNotes::MODERATORS => $this->rooms->roleOf($notes->getToken(), $userId) === TalkRooms::MODERATOR,
            CallNotes::EVERYBODY => $this->rooms->roleOf($notes->getToken(), $userId) !== null,
            default => false,
        };
    }

    private function isHelper(CallNotes $notes, string $userId): bool {
        return isset($notes->readHelpers()[$userId]) && $this->isInvited($notes, $userId);
    }

    /** Only documents this user could share as well */
    private function findTranscript(string $userId, int $fileId): ?File {
        $file = $this->rootFolder->getUserFolder($userId)->getFirstNodeById($fileId);
        return $file instanceof File && $file->getMimeType() === 'text/markdown' && $file->isShareable() && $file->isUpdateable() ? $file : null;
    }

    private function canEdit(string $userId, int $fileId): bool {
        foreach ($this->rootFolder->getUserFolder($userId)->getById($fileId) as $file) {
            if ($file->isUpdateable()) {
                return true;
            }
        }
        return false;
    }

    /**
     * In public conversations the document is shared for reading only.
     *
     * @throws NotPermittedException because of the rules of the administrators, or
     *   because the document is shared with this person already
     */
    private function letEdit(CallNotes $notes, string $userId, File $file): IShare {
        try {
            $share = $this->shares->createShare($this->shares->newShare()
                ->setNode($file)
                ->setShareType(IShare::TYPE_USER)
                ->setSharedWith($userId)
                ->setSharedBy($notes->getUserId())
                ->setPermissions(Constants::PERMISSION_READ | Constants::PERMISSION_UPDATE));
            return $this->shares->acceptShare($share, $userId);
        } catch (\Exception $e) {
            $this->logger->warning('[Scribe] Could not let somebody edit a transcript: ' . Failure::describe($e));
            if (isset($share)) {
                $this->shares->deleteShare($share);
            }
            throw new NotPermittedException('Cannot edit the transcript', 0, $e);
        }
    }

    /** @throws DoesNotExistException if the invitation was taken back in these milliseconds */
    private function remember(int $id, string $userId, ?IShare $share): void {
        do {
            $notes = $this->mapper->find($id);
            if (!$this->isInvited($notes, $userId)) {
                throw new DoesNotExistException('No such notes');
            }
            $helpers = $notes->readHelpers();
            if (isset($helpers[$userId]) && $share === null) {
                return;
            }
            $helpers[$userId] = [...$helpers[$userId] ?? [], ...($share === null ? [] : [$share->getFullId()])];
        } while (!$this->mapper->swap($notes, 'helpers', $this->encode($helpers)));
    }

    /**
     * Whoever is not invited any more cannot edit the document either: the invitation
     * counts for fewer people than before, or somebody has left the conversation. After the
     * end of the transcript nobody looks any more, so that the others can finish their corrections.
     *
     * @return array|null what they have done, if nobody is invited any more
     */
    private function withdraw(int $id): ?array {
        do {
            $notes = $this->mapper->find($id);
            $helpers = $notes->readHelpers();
            $gone = array_filter($helpers, fn (int|string $userId): bool => !$this->isInvited($notes, (string)$userId), ARRAY_FILTER_USE_KEY);
        } while ($gone !== [] && !$this->mapper->swap($notes, 'helpers', $this->encode(array_diff_key($helpers, $gone))));
        foreach (array_merge(...array_values($gone)) as $shareId) {
            try {
                $this->shares->deleteShare($this->shares->getShareById($shareId));
            } catch (ShareNotFound) {
                // Removed by hand
            }
        }
        do {
            $notes = $this->mapper->find($id);
            $last = $notes->getAudience() === CallNotes::NOBODY ? $notes->readState() : null;
        } while ($last !== null && !$this->mapper->swap($notes, 'state', null));
        return $last;
    }

    private function encode(array $helpers): string {
        return json_encode((object)$helpers, JSON_THROW_ON_ERROR);
    }

    private function nameOf(string $userId): string {
        return $this->users->getDisplayName($userId) ?? $userId;
    }
}
