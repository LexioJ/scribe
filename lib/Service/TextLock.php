<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCP\Files\File;
use OCP\Files\Lock\ILock;
use OCP\Files\Lock\ILockManager;
use OCP\Files\Lock\LockContext;
use Psr\Log\LoggerInterface;

/** The Text app only unlocks a file when its editor is closed properly. Otherwise nobody could ever rename, delete or replace it. */
class TextLock {
    public function __construct(
        private ILockManager $lockManager,
        private TextSessions $sessions,
        private LoggerInterface $logger,
    ) {}

    /**
     * Give back the lock of Text if nobody has the file open. If that is not certain, it stays, and so does every other lock.
     *
     * @param string|null $exceptUser Ignore sessions of this user
     */
    public function releaseIfClosed(File $file, ?string $exceptUser = null): void {
        try {
            // Mostly there is none any more. Unlocking then fails, and each closed page left a warning in the log.
            if (!$this->lockManager->isLockProviderAvailable()) {
                return;
            }
            $ofText = array_filter($this->lockManager->getLocks($file->getId()), fn (ILock $lock): bool => $lock->getType() === ILock::TYPE_APP && $lock->getOwner() === 'text');
            if ($ofText !== [] && !$this->sessions->isOpen($file->getId(), $exceptUser)) {
                $this->lockManager->unlock(new LockContext($file, ILock::TYPE_APP, 'text'));
            }
        } catch (\Throwable $e) {
            // Includes a changed Text app: rather leave the file locked
            $this->logger->warning('[Scribe] Could not unlock transcript: ' . Failure::describe($e));
        }
    }
}
