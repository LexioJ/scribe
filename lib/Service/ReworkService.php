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
use OCP\Lock\LockedException;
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
    /** If nothing was recognized while recording, this sound is all there is. So it is tried for about a day, at last every hour. */
    private const MAX_ATTEMPTS_WITHOUT_TEXT = 31;
    private const RETRY_AT_LEAST_EVERY_SECONDS = 3600;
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
        private TextLock $lock,
        private IRootFolder $rootFolder,
        private SoundsService $sounds,
        private IJobList $jobList,
        private INotificationManager $notifications,
        private IFactory $l10nFactory,
        private IConfig $config,
        private ITimeFactory $time,
        private LoggerInterface $logger,
    ) {}

    /** @param string|null $key see isBegunWith() */
    public function create(string $userId, ?string $key = null, bool $isLater = false): Recording {
        $recording = new Recording();
        // A page that was opened before that may not know it
        $isOffline = !$isLater && $this->settings->getUserTranscriptionMode($userId) === 'offline';
        $details = ($key === null ? [] : ['key' => $key]) + ($isOffline ? ['isOffline' => true] : []);
        if ($details !== []) {
            $recording->setDetails(json_encode(['bytes' => 0] + $details, JSON_THROW_ON_ERROR));
        }
        $recording->setUserId($userId);
        $recording->setStatus(Recording::RECORDING);
        $recording->setAttempts(0);
        $recording->setCreated($this->time->getTime());
        $recording->setUpdated($this->time->getTime());
        return $this->mapper->insert($recording);
    }

    /** Whether this browser has begun it already, and only the answer about it got lost. With the first piece of sound it knows the number, and the key goes. */
    public function isBegunWith(Recording $recording, string $key): bool {
        return $recording->getStatus() === Recording::RECORDING && $recording->getDetails() !== null && ($recording->readDetails()['key'] ?? null) === $key;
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
        $recording->setDetails(json_encode(['bytes' => $bytes] + ($this->wasOffline($recording) ? ['isOffline' => true] : []), JSON_THROW_ON_ERROR));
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
     * @param array{turns: array, accounts: array<string, string>, people?: list<string>, labels?: array<string, string>, live: array, hasHeadings: bool, isEdited: bool, tail: int, language: string, extension: string, isImport: bool, seconds?: int|null, duration?: float|null} $details
     * @return bool false if sound is missing
     */
    public function start(Recording $recording, File $transcript, int $chunks, #[\SensitiveParameter] array $details): bool {
        if (!$this->storage->join($recording->getId(), $chunks)) {
            return false;
        }
        if ($this->isOver($recording, Recording::RECORDING)) {
            return $this->hasBegun($recording);
        }
        $content = $transcript->getContent();
        $tail = $details['tail'] ?? 0;
        // If the end of the file is not what was dictated last, never replace it
        if ($tail > 0 && !$this->writer->endsWith($content, $tail, array_column($details['live'], 'text'))) {
            $details['isEdited'] = true;
        }
        if ($details['hasHeadings'] && $this->writer->hasOwnText($content)) {
            $details['isEdited'] = true;
        }
        $details['bodyHash'] = $this->writer->hashBody($content, $tail, $details['hasHeadings']);
        $details['wordsHash'] = $this->writer->hashWords($content, $details['hasHeadings']);
        $details['topics'] = count($this->writer->listTopics($content, $details['hasHeadings']));
        $details['mentions'] = $this->writer->countMentions($content, $details['hasHeadings']);
        if ($this->wasOffline($recording)) {
            $details['isOffline'] = true;
        }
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
            $this->settings->refresh($recording->getUserId());
            if ($this->isOfflineNow($recording) && !$this->isSentAnyway($recording)) {
                if (!$this->isOver($recording, Recording::RUNNING)) {
                    $this->fail($recording);
                }
                return;
            }
            $words = $this->settings->getAllWords($recording->getUserId());
            $segments = $this->speech->transcribe(
                $this->storage->audio($recording->getId()),
                $recording->getUserId(),
                $details['language'],
                !$this->writer->hasHeardVoices($details['turns']),
                $details['extension'] ?? 'webm',
                $this->wordList->hint($words),
            );
            if (is_numeric($details['duration'] ?? null)) {
                $segments = $this->writer->endWithSound($segments, (float)$details['duration']);
            }
            if ($segments === []) {
                $this->retryOrFail($recording, true);
                return;
            }
            $segments = $this->writer->fillGaps($segments, $details['live']);
            $l = $this->l10n($recording);
            $named = $this->writer->assignNames($segments, $details['turns'], fn (int $n): string => $l->t('Person %s', [(string)$n]), $details['live']);
            // Not before: where a text without marks is divided was counted in the words of the service
            foreach ($named as &$segment) {
                $segment['text'] = $this->wordList->correct($segment['text'], $words);
            }
            unset($segment);
            // Only when it is put in, the transcript tells which headings people have in it: see putIntoTranscript()
            $this->storage->finish($recording->getId(), json_encode($named, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE));
        } catch (ServiceOffException) {
            // Another service may have been chosen in this moment
            $this->retryOrFail($recording, isOff: $this->speech->isOff());
            return;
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

    /** All of its sound has arrived, and the work on it goes on */
    private function hasBegun(Recording $recording): bool {
        try {
            return in_array($this->mapper->find($recording->getId())->getStatus(), [Recording::WAITING, Recording::RUNNING, Recording::READY, Recording::APPLYING], true);
        } catch (DoesNotExistException) {
            return false;
        }
    }

    /** Somebody has ended it in the meantime, see abandonAll(). Then nothing that has just been stored may stay. */
    private function isOver(Recording $recording, string $status): bool {
        try {
            if ($this->mapper->find($recording->getId())->getStatus() === $status) {
                return false;
            }
            // A proxy has given up, the browser has sent the same once more, and that was faster. The sound is needed.
            if ($status === Recording::RECORDING && $this->hasBegun($recording)) {
                return true;
            }
        } catch (DoesNotExistException) {
            // Cancelled
        }
        $this->storage->delete($recording->getId());
        return true;
    }

    /**
     * Never at once if anybody has heard something, or if this sound is all there is: a service makes mistakes, and may be away.
     *
     * @param array $details as they were before this try
     */
    private function maxAttempts(Recording $recording, array $details, bool $hasNoVoice, bool $isOff): int {
        if ($this->hasLiveText($recording)) {
            return self::MAX_ATTEMPTS;
        }
        if ($isOff) {
            // Maybe the administrators are only changing something
            return self::MAX_ATTEMPTS_WITHOUT_TEXT;
        }
        if ($this->isImport($recording)) {
            return $hasNoVoice ? 1 : self::MAX_ATTEMPTS;
        }
        if (!$hasNoVoice) {
            return self::MAX_ATTEMPTS_WITHOUT_TEXT;
        }
        // The second empty answer in a row decides, not one that has followed an error
        return ($details['hasNoVoice'] ?? false) ? 2 : PHP_INT_MAX;
    }

    /**
     * The page says why, also while it waits for the next try.
     *
     * @param bool $hasNoVoice the service has heard nobody
     * @param bool $isOff there is no service any more, and nothing was sent
     */
    private function retryOrFail(Recording $recording, bool $hasNoVoice = false, bool $isOff = false): void {
        if ($this->isOver($recording, Recording::RUNNING)) {
            return;
        }
        $details = $recording->readDetails();
        $wasOff = $details['isOff'] ?? false;
        if (($details['hasNoVoice'] ?? false) !== $hasNoVoice || $wasOff !== $isOff) {
            $recording->setDetails(json_encode(['hasNoVoice' => $hasNoVoice, 'isOff' => $isOff] + $details, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE));
        }
        if ($wasOff && !$isOff) {
            // Until now there was nobody to ask
            $recording->setAttempts(0);
        }
        $recording->setAttempts($recording->getAttempts() + 1);
        $recording->setUpdated($this->time->getTime());
        if ($recording->getAttempts() < $this->maxAttempts($recording, $details, $hasNoVoice, $isOff)) {
            $recording->setStatus(Recording::WAITING);
            $this->mapper->update($recording);
            $this->jobList->scheduleAfter(
                ReworkRecording::class,
                $this->time->getTime() + min(self::RETRY_AFTER_SECONDS * $recording->getAttempts(), self::RETRY_AT_LEAST_EVERY_SECONDS),
                ['id' => $recording->getId()],
            );
            return;
        }
        $this->fail($recording, $hasNoVoice, $isOff);
    }

    private function fail(Recording $recording, bool $hasNoVoice = false, bool $isOff = false): void {
        $recording->setStatus(Recording::FAILED);
        $recording->setUpdated($this->time->getTime());
        try {
            $this->mapper->update($recording);
        } finally {
            $this->storage->delete($recording->getId());
        }
        $file = $this->transcript($recording);
        if ($file !== null) {
            $hasNoText = $this->isImport($recording) || !$this->hasLiveText($recording);
            $this->notify($recording, $file, match (true) {
                $hasNoVoice => $hasNoText ? 'no_voice_import' : 'no_voice',
                $isOff && $hasNoText => 'service_off',
                default => $hasNoText ? 'transcription_failed' : 'improvement_failed',
            });
        }
    }

    /**
     * Put the finished text into the transcript.
     *
     * @param bool $mayReplace false if someone has the transcript open
     * @param bool $notify Whether to tell the user
     * @return array{file: File, isReplaced: bool}|null null if the user deleted the transcript, or somebody else is doing it right now
     */
    public function apply(Recording $recording, bool $mayReplace, bool $notify): ?array {
        // The browser and the clean-up may have found it at the same time. Two of them would make two files.
        $readySince = $recording->getUpdated();
        if (!$this->mapper->claim($recording, Recording::READY, Recording::APPLYING, $this->time->getTime())) {
            return null;
        }
        try {
            $result = $this->putIntoTranscript($recording, $mayReplace);
        } catch (\Throwable $e) {
            // For example a locked file: the next one tries again, and nobody waits longer for that
            $this->mapper->claim($recording, Recording::APPLYING, Recording::READY, $readySince);
            throw $e;
        }
        $this->discard($recording);
        if ($result !== null && $notify) {
            $this->notify($recording, $result['file'], $this->isImport($recording) ? 'transcribed' : 'improved');
        }
        return $result;
    }

    /** @return array{file: File, isReplaced: bool}|null null if there is no transcript any more */
    private function putIntoTranscript(Recording $recording, bool $mayReplace): ?array {
        $file = $this->transcript($recording);
        if ($file === null) {
            return null;
        }
        $details = $recording->readDetails();
        $content = $file->getContent();
        // A dictation that went on: only its last paragraphs are new
        $tail = $details['tail'] ?? 0;
        $topics = $this->writer->listTopics($content, $details['hasHeadings']);
        $isSame = $this->writer->hashBody($content, $tail, $details['hasHeadings']) === $details['bodyHash']
            // A heading that has come or gone in the middle of a paragraph
            || (count($topics) + ($details['topics'] ?? 0) > 0 && $this->writer->hashWords($content, $details['hasHeadings']) === ($details['wordsHash'] ?? null));
        $isUnchanged = !$details['isEdited'] && $isSame;
        // Whoever has taken a mention away does not get it again. One more is something somebody has written.
        $added = $this->writer->countMentions($content, $details['hasHeadings']) - ($details['mentions'] ?? 0);
        $isUnchanged = $isUnchanged && $added <= 0;
        $result = $this->storage->result($recording->getId());
        $segments = json_decode($result, true);
        // From before an update it is the text itself
        if (is_array($segments)) {
            // A page from before an update does not tell who takes part
            $people = ($details['people'] ?? []) ?: null;
            $result = $this->writer->write($segments, $details['hasHeadings'], $details['accounts'] ?? [], $people, $details['labels'] ?? [], $content);
        }
        if ($added < 0) {
            $result = $this->writer->withoutMentions($result);
        }
        $improved = $this->writer->replaceBody($content, $result, $isUnchanged ? $tail : 0, $details['hasHeadings']);
        $hasAllTopics = !$isUnchanged || $this->writer->hasAllHeadings($content, $improved);
        if (!$hasAllTopics) {
            $this->logger->warning('[Scribe] Headings are missing in a more accurate text, so it becomes a second file');
        }
        $isReplaced = $mayReplace && $isUnchanged && $hasAllTopics && $file->isUpdateable();
        if (trim($content) === '') {
            // The browser could not write anything, not even the title
            $title = pathinfo($file->getName(), PATHINFO_FILENAME);
            $improved = '# ' . $this->writer->write([['start' => 0, 'end' => 0, 'text' => $title, 'name' => '']], false) . "\n\n---\n\n$improved";
        }
        // Somebody may have stored something while the text was being written. Then theirs stays, as always.
        if ($isReplaced && $this->transcript($recording)?->getContent() === $content) {
            $file->putContent($improved);
        } else {
            $isReplaced = false;
            $folder = $file->getParent();
            $name = $this->l10n($recording)->t('%s (improved)', [pathinfo($file->getName(), PATHINFO_FILENAME)]);
            $file = $folder->newFile($folder->getNonExistingName($name . '.md'), $improved);
            $this->sounds->copy((int)$recording->getFileId(), $file->getId());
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
            $file = $isOpen ? null : $this->transcript($recording);
            if ($file !== null) {
                // Text may have locked it after the page was closed, and nobody else would ever unlock it
                $this->lock->releaseIfClosed($file);
            }
            try {
                $this->apply($recording, !$isOpen, true);
            } catch (LockedException $e) {
                // Somebody else keeps it locked. Rather a second file than a text nobody ever gets to know about.
                if (!$hasWaited) {
                    throw $e;
                }
                $this->apply($recording, false, true);
            }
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
        $this->forEach($this->mapper->findByStatus(Recording::READY), $this->applyWhenClosed(...));
        // Nextcloud forgets a job as soon as it begins. If it breaks off before it has changed anything, nobody would come back.
        $this->forEach($this->mapper->findByStatus(Recording::WAITING), function (Recording $recording) use ($now): void {
            $argument = ['id' => $recording->getId()];
            if ($recording->getUpdated() < $now - self::RETRY_AFTER_SECONDS && !$this->jobList->has(ReworkRecording::class, $argument)) {
                $this->jobList->add(ReworkRecording::class, $argument);
            }
        });
        foreach ([Recording::RUNNING, Recording::APPLYING] as $status) {
            $this->forEach($this->mapper->findByStatus($status), function (Recording $recording) use ($now): void {
                if ($recording->getUpdated() < $now - self::GIVE_UP_AFTER_SECONDS) {
                    $this->fail($recording);
                }
            });
        }
        $this->forEach($this->mapper->findByStatus(Recording::RECORDING), function (Recording $recording) use ($now): void {
            if ($recording->getUpdated() < $now - self::ABANDONED_AFTER_SECONDS) {
                $this->discard($recording);
            }
        });
        $this->forEach($this->mapper->findCreatedBefore($now - self::KEEP_SECONDS), $this->discard(...));
    }

    /**
     * If one of them fails, the others still have their turn: the sound of nobody may stay because of somebody else's.
     *
     * @param list<Recording> $recordings
     * @param callable(Recording): void $do
     */
    private function forEach(array $recordings, callable $do): void {
        foreach ($recordings as $recording) {
            try {
                $do($recording);
            } catch (\Throwable $e) {
                $this->logger->error('[Scribe] Could not end a recording. ' . Failure::describe($e));
            }
        }
    }

    /**
     * Nobody looks after them any more: Scribe is being disabled, or removed, which Nextcloud does not tell apart. Its jobs
     * are lost with that, and so is the promise to delete the sound after a week.
     */
    public function abandonAll(): void {
        foreach ([Recording::RECORDING, Recording::WAITING, Recording::RUNNING, Recording::READY, Recording::APPLYING] as $status) {
            $this->forEach($this->mapper->findByStatus($status), $this->fail(...));
        }
    }

    public function deleteAllOf(string $userId): void {
        $this->forEach($this->mapper->findByUser($userId), $this->discard(...));
    }

    private function transcript(Recording $recording): ?File {
        $file = $this->rootFolder->getUserFolder($recording->getUserId())->getFirstNodeById((int)$recording->getFileId());
        return $file instanceof File ? $file : null;
    }

    /** "Only on this device" was chosen already when the recording began: then nobody has agreed to a service, whatever is chosen later */
    private function wasOffline(Recording $recording): bool {
        return $recording->getDetails() !== null && ($recording->readDetails()['isOffline'] ?? false);
    }

    /** Before the recording or since then somebody has chosen "Only on this device". Not for an import: they have chosen that file for it. */
    private function isOfflineNow(Recording $recording): bool {
        return !$this->isImport($recording) && ($this->wasOffline($recording) || $this->settings->getUserTranscriptionMode($recording->getUserId()) === 'offline');
    }

    /** They had agreed to it for this recording, and without the service there would be no text at all. The page says so. */
    public function isSentAnyway(Recording $recording): bool {
        return $this->isOfflineNow($recording) && !$this->wasOffline($recording) && !$this->hasLiveText($recording);
    }

    /** Something was recognized while recording. Otherwise its sound is all there is. */
    public function hasLiveText(Recording $recording): bool {
        return preg_match('/[\p{L}\p{N}]/u', implode(' ', array_column($recording->readDetails()['live'] ?? [], 'text'))) === 1;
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
