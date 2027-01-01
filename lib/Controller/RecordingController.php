<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Db\Recording;
use OCA\Scribe\Db\RecordingMapper;
use OCA\Scribe\Service\ReworkService;
use OCA\Scribe\Service\Shares;
use OCA\Scribe\Service\SpeechService;
use OCA\Scribe\Service\TextSessions;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Db\DoesNotExistException;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\Files\File;
use OCP\Files\IRootFolder;
use OCP\Files\NotPermittedException;
use OCP\IRequest;
use OCP\Lock\LockedException;

/** Sound for the more accurate transcript. Everyone only reaches their own recordings. */
class RecordingController extends Controller {
    /** 10 seconds are about 40 kB */
    private const MAX_CHUNK_BYTES = 4_000_000;
    private const MAX_FILE_BYTES = 2_000_000_000;
    /** More than 24 hours */
    private const MAX_CHUNKS = 10_000;
    /** The browser sends a piece that often, see useAudioUpload.js */
    private const CHUNK_SECONDS = 10;
    /** At the same time. The sound does not count towards the quota of a user, so it needs a limit of its own. */
    private const MAX_RECORDINGS = 20;
    /** A transcript of 24 hours has about 1 MB */
    private const MAX_TRANSCRIPT_BYTES = 20_000_000;

    public function __construct(
        IRequest $request,
        private RecordingMapper $mapper,
        private ReworkService $rework,
        private SpeechService $speech,
        private TextSessions $sessions,
        private IRootFolder $rootFolder,
        private ?string $userId,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    /**
     * @param string $key Known only to the browser that begins: if the answer gets lost, it asks again for the same recording
     * @param bool $isLater The recording is over, and was begun when its sound was allowed to go to the service
     */
    #[NoAdminRequired]
    public function create(string $key = '', bool $isLater = false): JSONResponse {
        if (!$this->speech->isReady()) {
            return new JSONResponse([], 409);
        }
        $key = preg_match('/^[a-z0-9-]{16,64}$/', $key) === 1 ? $key : null;
        $all = $this->mapper->findByUser((string)$this->userId);
        foreach ($key === null ? [] : $all as $recording) {
            if ($this->rework->isBegunWith($recording, $key)) {
                return new JSONResponse(['id' => $recording->getId()], 201);
            }
        }
        $open = array_filter($all, fn (Recording $recording): bool => $recording->getStatus() !== Recording::FAILED);
        if (count($open) >= self::MAX_RECORDINGS) {
            return new JSONResponse([], 429);
        }
        return new JSONResponse(['id' => $this->rework->create((string)$this->userId, $key, $isLater)->getId()], 201);
    }

    #[NoAdminRequired]
    public function addChunk(int $id, int $number): JSONResponse {
        $recording = $this->find($id, Recording::RECORDING);
        if ($recording === null) {
            return new JSONResponse([], 404);
        }
        $data = file_get_contents('php://input', length: self::MAX_CHUNK_BYTES + 1);
        if ($number < 0 || $number >= self::MAX_CHUNKS || !is_string($data) || $data === '' || strlen($data) > self::MAX_CHUNK_BYTES) {
            return new JSONResponse([], 400);
        }
        return new JSONResponse([], $this->rework->addSound($recording, $number, $data, self::MAX_FILE_BYTES) ? 200 : 413);
    }

    /** Use a recording from the user's files instead of sending its sound */
    #[NoAdminRequired]
    public function copy(int $id, int $fileId): JSONResponse {
        $recording = $this->find($id, Recording::RECORDING);
        $file = $this->rootFolder->getUserFolder((string)$this->userId)->getFirstNodeById($fileId);
        if ($recording === null || !$file instanceof File || !$file->isReadable()) {
            return new JSONResponse([], 404);
        }
        if (!preg_match('#^(audio|video)/#', $file->getMimeType()) || $file->getSize() > self::MAX_FILE_BYTES) {
            return new JSONResponse([], 400);
        }
        if (!Shares::mayDownload($file)) {
            return new JSONResponse([], 403);
        }
        $this->rework->copySound($recording, $file);
        return new JSONResponse([]);
    }

    /**
     * The recording is over.
     *
     * @param int $fileId The live transcript
     * @param int $chunks How many were sent
     * @param list<array{from: float, name: string, kind?: string}> $turns Who was speaking from when on, see TranscriptWriter::assignNames()
     * @param list<array{start: float, end: float, text: string}> $live What was recognized while recording
     * @param bool $isEdited Whether someone changed the text while recording
     * @param array<string, string> $accounts User ID for names of people with an account
     * @param list<string> $people Names of everybody who takes part, whether they have said something or not
     * @param array<string, string> $labels What people read for names that only tell two people with the same one apart
     * @param int $tail So many paragraphs at the end belong to this recording, 0 for the whole transcript
     * @param string|null $source File name of a recording made elsewhere; there is no live text then
     * @param float|null $duration Seconds of sound the browser has recorded, null from a page before an update
     */
    #[NoAdminRequired]
    public function finish(int $id, int $fileId, int $chunks, #[\SensitiveParameter] array $turns, #[\SensitiveParameter] array $live, bool $hasHeadings, bool $isEdited, string $language, #[\SensitiveParameter] array $accounts = [], int $tail = 0, #[\SensitiveParameter] ?string $source = null, ?float $duration = null, #[\SensitiveParameter] array $people = [], #[\SensitiveParameter] array $labels = []): JSONResponse {
        $recording = $this->find($id, Recording::RECORDING);
        $file = $this->rootFolder->getUserFolder((string)$this->userId)->getFirstNodeById($fileId);
        if ($recording === null || !$file instanceof File) {
            return new JSONResponse([], 404);
        }
        if ($file->getMimeType() !== 'text/markdown' || $file->getSize() > self::MAX_TRANSCRIPT_BYTES) {
            return new JSONResponse([], 400);
        }
        $names = [];
        foreach ($turns as $turn) {
            if (is_array($turn) && is_numeric($turn['from'] ?? null) && is_string($turn['name'] ?? null)) {
                $names[] = ['from' => (float)$turn['from'], 'name' => mb_substr($turn['name'], 0, 200),
                    // A page from before an update does not say it. Then the names win, as they did there.
                    'kind' => in_array($turn['kind'] ?? null, ['clicked', 'given', 'added'], true) ? $turn['kind'] : 'heard'];
            }
        }
        $pieces = [];
        foreach ($live as $piece) {
            if (is_array($piece) && is_numeric($piece['start'] ?? null) && is_numeric($piece['end'] ?? null) && is_string($piece['text'] ?? null)) {
                $pieces[] = ['start' => (float)$piece['start'], 'end' => (float)$piece['end'], 'text' => $piece['text']];
            }
        }
        $isStarted = $chunks <= self::MAX_CHUNKS && $this->rework->start($recording, $file, $chunks, [
            'turns' => $names,
            'accounts' => array_filter($accounts, is_string(...)),
            'people' => array_values(array_map(fn (string $name): string => mb_substr($name, 0, 200), array_filter($people, is_string(...)))),
            'labels' => array_filter($labels, is_string(...)),
            'live' => $pieces,
            'hasHeadings' => $hasHeadings,
            'isEdited' => $isEdited,
            'tail' => max(0, $tail),
            'language' => preg_match('/^[a-z]{2,3}$/', $language) ? $language : 'en',
            // Speech servers look at the extension
            'extension' => $source === null ? 'webm' : $this->extension($source),
            'isImport' => $source !== null,
            'seconds' => $source === null ? $chunks * self::CHUNK_SECONDS : null,
            // Text behind it is dropped, so only if it fits what has arrived. Nobody knows it of a file from elsewhere.
            'duration' => $source === null && $duration !== null && $duration > max(0, ($chunks - 2) * self::CHUNK_SECONDS) ? $duration : null,
        ]);
        return new JSONResponse([], $isStarted ? 200 : 409);
    }

    /** State of the work on a transcript, null if there is none. seconds: about how long the recording is, null if unknown. hasNoVoice, isOff: why it has failed. hasLiveText: the transcript has a text already. isSentAnyway: see there. */
    #[NoAdminRequired]
    public function status(int $fileId): JSONResponse {
        $recording = $this->mapper->findByFile($fileId, (string)$this->userId);
        if ($recording === null) {
            return new JSONResponse(null);
        }
        $details = $recording->readDetails();
        return new JSONResponse(['id' => $recording->getId(), 'status' => $recording->getStatus(), 'isImport' => $details['isImport'] ?? false, 'seconds' => $details['seconds'] ?? null,
            'hasNoVoice' => $details['hasNoVoice'] ?? false, 'isOff' => $details['isOff'] ?? false, 'hasLiveText' => $this->rework->hasLiveText($recording), 'isSentAnyway' => $this->rework->isSentAnyway($recording)]);
    }

    /**
     * Use the finished text now; the browser has just closed the transcript.
     *
     * @param bool $notify Whether the user is not looking at the page
     */
    #[NoAdminRequired]
    public function apply(int $id, bool $notify = false): JSONResponse {
        $recording = $this->find($id, Recording::READY);
        if ($recording === null) {
            return new JSONResponse([], 404);
        }
        try {
            $isOpen = $this->sessions->isOpen((int)$recording->getFileId(), $this->userId);
            $result = $this->rework->apply($recording, !$isOpen, $notify);
        } catch (LockedException) {
            return new JSONResponse([], 423);
        } catch (NotPermittedException) {
            return new JSONResponse([], 403);
        }
        if ($result === null) {
            return new JSONResponse([], 404);
        }
        $home = $this->rootFolder->getUserFolder((string)$this->userId);
        return new JSONResponse([
            'isReplaced' => $result['isReplaced'],
            'fileId' => $result['file']->getId(),
            'path' => ltrim((string)$home->getRelativePath($result['file']->getPath()), '/'),
        ]);
    }

    /** Cancel, or dismiss a failure */
    #[NoAdminRequired]
    public function delete(int $id): JSONResponse {
        $recording = $this->find($id);
        if ($recording === null) {
            return new JSONResponse([], 404);
        }
        $this->rework->discard($recording);
        return new JSONResponse([]);
    }

    private function extension(string $name): string {
        $extension = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        return preg_match('/^[a-z0-9]{2,4}$/', $extension) ? $extension : 'webm';
    }

    private function find(int $id, ?string $status = null): ?Recording {
        try {
            $recording = $this->mapper->find($id, (string)$this->userId);
        } catch (DoesNotExistException) {
            return null;
        }
        return $status === null || $recording->getStatus() === $status ? $recording : null;
    }
}
