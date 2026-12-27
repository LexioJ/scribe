<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Text\Service\SessionService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\Files\File;
use OCP\Files\IRootFolder;
use OCP\Files\Lock\ILock;
use OCP\Files\Lock\ILockManager;
use OCP\Files\Lock\LockContext;
use OCP\IRequest;
use OCP\Server;
use Psr\Log\LoggerInterface;

class TranscriptController extends Controller {
    public function __construct(
        IRequest $request,
        private IRootFolder $rootFolder,
        private ILockManager $lockManager,
        private LoggerInterface $logger,
        private ?string $userId,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    /**
     * Unlock a transcript whose browser tab was closed.
     *
     * The Text app only unlocks a file when its editor is closed properly.
     * Otherwise the file could never be renamed or deleted in Files.
     */
    #[NoAdminRequired]
    public function release(int $fileId): JSONResponse {
        $file = $this->rootFolder->getUserFolder((string)$this->userId)->getFirstNodeById($fileId);
        if (!$file instanceof File || !$file->isUpdateable()) {
            return new JSONResponse([], 404);
        }
        try {
            if ($this->lockManager->isLockProviderAvailable() && !$this->isOpenForOthers($fileId)) {
                $this->lockManager->unlock(new LockContext($file, ILock::TYPE_APP, 'text'));
            }
        } catch (\Throwable $e) {
            // Includes a changed Text app: rather leave the file locked
            $this->logger->warning('[Scribe] Could not unlock transcript', ['exception' => $e]);
        }
        return new JSONResponse([]);
    }

    private function isOpenForOthers(int $fileId): bool {
        $sessions = Server::get(SessionService::class)->getActiveSessions($fileId);
        return array_filter($sessions, fn (array $session): bool => $session['userId'] !== $this->userId) !== [];
    }
}
