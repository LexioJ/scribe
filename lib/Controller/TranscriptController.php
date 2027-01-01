<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\Shares;
use OCA\Scribe\Service\TextLock;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\Files\File;
use OCP\Files\IRootFolder;
use OCP\Lock\LockedException;
use OCP\IRequest;

class TranscriptController extends Controller {
    /** A transcript of 24 hours has about 1 MB */
    private const MAX_BYTES = 5_000_000;

    public function __construct(
        IRequest $request,
        private IRootFolder $rootFolder,
        private TextLock $lock,
        private ?string $userId,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    /**
     * What stands in the file right now, wherever it was moved to: the browser looks whether everything was stored.
     * Only for whoever may change it, others have nothing to store. Without content if nobody can look: the share does not
     * allow a download, or it is no transcript at all.
     */
    #[NoAdminRequired]
    public function show(int $fileId): JSONResponse {
        $home = $this->rootFolder->getUserFolder((string)$this->userId);
        $file = $home->getFirstNodeById($fileId);
        if (!$file instanceof File || !$file->isUpdateable()) {
            return new JSONResponse([], 404);
        }
        try {
            // First the etag: if somebody writes in between, it is the old one, and nothing can be overwritten with it
            $etag = $file->getEtag();
            $mtime = $file->getMTime();
            $content = $file->getSize() <= self::MAX_BYTES && Shares::mayDownload($file) ? $file->getContent() : null;
            return new JSONResponse([
                'path' => ltrim((string)$home->getRelativePath($file->getPath()), '/'),
                'etag' => $etag,
                // Text compares with it as well, see isOlderState() in the browser
                'mtime' => $mtime,
                // Anything else than UTF-8 could not be sent
                'content' => $content !== null && mb_check_encoding($content, 'UTF-8') ? $content : null,
            ]);
        } catch (LockedException) {
            return new JSONResponse([], 423);
        }
    }

    /**
     * Unlock a transcript whose browser tab was closed, see TextLock
     */
    #[NoAdminRequired]
    public function release(int $fileId): JSONResponse {
        $file = $this->rootFolder->getUserFolder((string)$this->userId)->getFirstNodeById($fileId);
        if (!$file instanceof File || !$file->isUpdateable()) {
            return new JSONResponse([], 404);
        }
        $this->lock->releaseIfClosed($file, $this->userId);
        return new JSONResponse([]);
    }
}
