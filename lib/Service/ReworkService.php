<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\BackgroundJob\ReworkRecording;
use OCA\Scribe\Db\Recording;
use OCA\Scribe\Db\RecordingMapper;
use OCP\AppFramework\Db\DoesNotExistException;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\BackgroundJob\IJobList;
use OCP\Files\File;
use OCP\Files\IRootFolder;
use OCP\IConfig;
use OCP\L10N\IFactory;
use OCP\Notification\IManager as INotificationManager;
use Psr\Log\LoggerInterface;

/**
 * Writes a more accurate transcript from the sound of a finished recording.
 *
 * The live transcript is never at risk: if anything fails it stays, and if
 * someone edited it the new text becomes a second file.
 */
class ReworkService {
    private const MAX_ATTEMPTS = 3;
    private const RETRY_AFTER_SECONDS = 300;
    /** Sound is deleted after this time, whatever happened */
    private const KEEP_SECONDS = 7 * 86400;
    /** An aborted background job never reports back */
    private const GIVE_UP_AFTER_SECONDS = 3 * 3600;
    /** No new sound for this long: the browser was closed. Pauses can take a while. */
    private const ABANDONED_AFTER_SECONDS = 12 * 3600;
    /** How long to wait until a transcript that is ready gets closed */
    private const WAIT_FOR_CLOSING_SECONDS = 3600;

    public function __construct(
        private RecordingMapper $mapper,
        private RecordingStorage $storage,
        private SpeechService $speech,
        private TranscriptWriter $writer,
        private ConfigService $settings,
        private WordList $wordList,
        private TextSessions $sessions,
        private IRootFolder $rootFolder,
        private IJobList $jobList,
        private INotificationManager $notifications,
        private IFactory $l10nFactory,
        private IConfig $config,
        private ITimeFactory $time,
        private LoggerInterface $logger,
    ) {}

    public function create(string $userId): Recording {
        $recording = new Recording();
        $recording->setUserId($userId);
        $recording->setStatus(Recording::RECORDING);
        $recording->setAttempts(0);
        $recording->setCreated($this->time->getTime());
        $recording->setUpdated($this->time->getTime());
        return $this->mapper->insert($recording);
    }

    /** @return bool false if the recording would become larger than allowed */
    public function addSound(Recording $recording, int $number, #[\SensitiveParameter] string $data, int $maxBytes): bool {
        // Until start() the details only hold the size
        $bytes = ($recording->getDetails() === null ? 0 : $recording->readDetails()['bytes'] ?? 0) + strlen($data);
        if ($bytes > $maxBytes) {
            return false;
        }
        $this->storage->addChunk($recording->getId(), $number, $data);
        if ($this->isOver($recording, Recording::RECORDING)) {
            return false;
        }
        $recording->setDetails(json_encode(['bytes' => $bytes], JSON_THROW_ON_ERROR));
        $recording->setUpdated($this->time->getTime());
        $this->mapper->update($recording);
        return true;
    }

    public function copySound(Recording $recording, File $source): void {
        $this->storage->copy($recording->getId(), $source);
        if ($this->isOver($recording, Recording::RECORDING)) {
            return;
        }
        $recording->setUpdated($this->time->getTime());
        $this->mapper->update($recording);
    }

    /**
     * All sound has arrived; start working on it.
     *
     * @param array{turns: array, accounts: array<string, string>, live: array, hasHeadings: bool, isEdited: bool, tail: int, language: string, extension: string, isImport: bool} $details
     * @return bool false if sound is missing
     */
    public function start(Recording $recording, File $transcript, int $chunks, #[\SensitiveParameter] array $details): bool {
        if (!$this->storage->join($recording->getId(), $chunks) || $this->isOver($recording, Recording::RECORDING)) {
            return false;
        }
        $content = $transcript->getContent();
        $tail = $details['tail'] ?? 0;
        // If the end of the file is not what was dictated last, never replace it
        if ($tail > 0 && !$this->writer->endsWith($content, $tail, array_column($details['live'], 'text'))) {
            $details['isEdited'] = true;
        }
        $details['bodyHash'] = $this->writer->hashBody($content, $tail);
        $recording->setFileId($transcript->getId());
        $recording->setDetails(json_encode($details, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE));
        $recording->setStatus(Recording::WAITING);
        $recording->setUpdated($this->time->getTime());
        $this->mapper->update($recording);
        $this->jobList->add(ReworkRecording::class, ['id' => $recording->getId()]);
        return true;
    }

    /** Runs in the background and may take as long as the recording itself */
    public function run(Recording $recording): void {
        if (!$this->mapper->claim($recording, Recording::WAITING, Recording::RUNNING, $this->time->getTime())) {
            return;
        }
        try {
            $details = $recording->readDetails();
            $words = $this->settings->getAllWords($recording->getUserId());
            $segments = $this->speech->transcribe(
                $this->storage->audio($recording->getId()),
                $recording->getUserId(),
                $details['language'],
                count(array_unique(array_column($details['turns'], 'name'))) < 2,
                $details['extension'] ?? 'webm',
                $this->wordList->hint($words),
            );
            if ($segments === []) {
                throw new \RuntimeException('No speech was recognized');
            }
            $segments = $this->writer->fillGaps($segments, $details['live']);
            foreach ($segments as &$segment) {
                $segment['text'] = $this->wordList->correct($segment['text'], $words);
            }
            unset($segment);
            $l = $this->l10n($recording);
            $named = $this->writer->assignNames($segments, $details['turns'], fn (int $n): string => $l->t('Person %s', [(string)$n]));
            $this->storage->finish($recording->getId(), $this->writer->write($named, $details['hasHeadings'], $details['accounts'] ?? []));
        } catch (\Throwable $e) {
            $this->logger->warning('[Scribe] Could not improve a transcript: ' . Failure::describe($e));
            $this->retryOrFail($recording);
            return;
        }
        // The user may have cancelled in the meantime
        if ($this->mapper->claim($recording, Recording::RUNNING, Recording::READY, $this->time->getTime())) {
            $this->applyWhenClosed($recording);
        } else {
            $this->storage->delete($recording->getId());
        }
    }

    /** Somebody has ended it in the meantime, see abandonAll(). Then nothing that has just been stored may stay. */
    private function isOver(Recording $recording, string $status): bool {
        try {
            if ($this->mapper->find($recording->getId())->getStatus() === $status) {
                return false;
            }
        } catch (DoesNotExistException) {
            // Cancelled
        }
        $this->storage->delete($recording->getId());
        return true;
    }

    private function retryOrFail(Recording $recording): void {
        if ($this->isOver($recording, Recording::RUNNING)) {
            return;
        }
        $recording->setAttempts($recording->getAttempts() + 1);
        $recording->setUpdated($this->time->getTime());
        if ($recording->getAttempts() < self::MAX_ATTEMPTS) {
            $recording->setStatus(Recording::WAITING);
            $this->mapper->update($recording);
            $this->jobList->scheduleAfter(
                ReworkRecording::class,
                $this->time->getTime() + self::RETRY_AFTER_SECONDS * $recording->getAttempts(),
                ['id' => $recording->getId()],
            );
            return;
        }
        $this->fail($recording);
    }

    private function fail(Recording $recording): void {
        $recording->setStatus(Recording::FAILED);
        $recording->setUpdated($this->time->getTime());
        try {
            $this->mapper->update($recording);
        } finally {
            $this->storage->delete($recording->getId());
        }
        $file = $this->transcript($recording);
        if ($file !== null) {
            $this->notify($recording, $file, $this->isImport($recording) ? 'transcription_failed' : 'improvement_failed');
        }
    }

    /**
     * Put the finished text into the transcript.
     *
     * @param bool $mayReplace false if someone has the transcript open
     * @param bool $notify Whether to tell the user
     * @return array{file: File, isReplaced: bool}|null null if the user deleted the transcript
     */
    public function apply(Recording $recording, bool $mayReplace, bool $notify): ?array {
        $file = $this->transcript($recording);
        if ($file === null) {
            $this->discard($recording);
            return null;
        }
        $details = $recording->readDetails();
        $content = $file->getContent();
        // A dictation that went on: only its last paragraphs are new
        $tail = $details['tail'] ?? 0;
        $isUnchanged = !$details['isEdited'] && $this->writer->hashBody($content, $tail) === $details['bodyHash'];
        $isReplaced = $mayReplace && $isUnchanged && $file->isUpdateable();
        $improved = $this->writer->replaceBody($content, $this->storage->result($recording->getId()), $isUnchanged ? $tail : 0);
        if ($isReplaced) {
            $file->putContent($improved);
        } else {
            $folder = $file->getParent();
            $name = $this->l10n($recording)->t('%s (improved)', [pathinfo($file->getName(), PATHINFO_FILENAME)]);
            $file = $folder->newFile($folder->getNonExistingName($name . '.md'), $improved);
        }
        $this->discard($recording);
        if ($notify) {
            $this->notify($recording, $file, $this->isImport($recording) ? 'transcribed' : 'improved');
        }
        return ['file' => $file, 'isReplaced' => $isReplaced];
    }

    /** Without a browser: never write into a transcript that is open */
    private function applyWhenClosed(Recording $recording): void {
        $isOpen = $recording->getFileId() !== null && $this->sessions->isOpen($recording->getFileId());
        $hasWaited = $recording->getUpdated() < $this->time->getTime() - self::WAIT_FOR_CLOSING_SECONDS;
        if ($isOpen && !$hasWaited) {
            return;
        }
        try {
            $this->apply($recording, !$isOpen, true);
        } catch (\Throwable $e) {
            // For example a locked file; the next clean-up tries again
            $this->logger->warning('[Scribe] Could not store an improved transcript: ' . Failure::describe($e));
        }
    }

    public function discard(Recording $recording): void {
        $this->storage->delete($recording->getId());
        $this->mapper->delete($recording);
    }

    /** Regularly: finish what waits for a closed file, and delete what is left over */
    public function cleanUp(): void {
        $now = $this->time->getTime();
        foreach ($this->mapper->findByStatus(Recording::READY) as $recording) {
            $this->applyWhenClosed($recording);
        }
        foreach ($this->mapper->findByStatus(Recording::RUNNING) as $recording) {
            if ($recording->getUpdated() < $now - self::GIVE_UP_AFTER_SECONDS) {
                $this->fail($recording);
            }
        }
        foreach ($this->mapper->findByStatus(Recording::RECORDING) as $recording) {
            if ($recording->getUpdated() < $now - self::ABANDONED_AFTER_SECONDS) {
                $this->discard($recording);
            }
        }
        foreach ($this->mapper->findCreatedBefore($now - self::KEEP_SECONDS) as $recording) {
            $this->discard($recording);
        }
    }

    /**
     * Nobody looks after them any more: Scribe is being disabled, or removed, which Nextcloud does not tell apart. Its jobs
     * are lost with that, and so is the promise to delete the sound after a week.
     */
    public function abandonAll(): void {
        foreach ([Recording::RECORDING, Recording::WAITING, Recording::RUNNING, Recording::READY] as $status) {
            foreach ($this->mapper->findByStatus($status) as $recording) {
                try {
                    $this->fail($recording);
                } catch (\Throwable $e) {
                    // The others still have to go
                    $this->logger->error('[Scribe] Could not end a recording. ' . Failure::describe($e));
                }
            }
        }
    }

    public function deleteAllOf(string $userId): void {
        foreach ($this->mapper->findByUser($userId) as $recording) {
            $this->discard($recording);
        }
    }

    private function transcript(Recording $recording): ?File {
        $file = $this->rootFolder->getUserFolder($recording->getUserId())->getFirstNodeById((int)$recording->getFileId());
        return $file instanceof File ? $file : null;
    }

    private function isImport(Recording $recording): bool {
        return $recording->readDetails()['isImport'] ?? false;
    }

    private function notify(Recording $recording, File $file, string $subject): void {
        $notification = $this->notifications->createNotification();
        $notification->setApp(Application::APP_ID)
            ->setUser($recording->getUserId())
            ->setDateTime($this->time->getDateTime())
            ->setObject('transcript', (string)$file->getId())
            ->setSubject($subject, ['name' => pathinfo($file->getName(), PATHINFO_FILENAME)]);
        $this->notifications->notify($notification);
    }

    private function l10n(Recording $recording): \OCP\IL10N {
        $language = $this->config->getUserValue($recording->getUserId(), 'core', 'lang', '') ?: null;
        return $this->l10nFactory->get(Application::APP_ID, $language);
    }
}
