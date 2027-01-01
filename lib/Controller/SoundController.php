<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Db\Sound;
use OCA\Scribe\Service\SoundsService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;

/** The sound recordings of a transcript, see SoundsService */
class SoundController extends Controller {
    public function __construct(
        IRequest $request,
        private SoundsService $sounds,
        private ?string $userId,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    #[NoAdminRequired]
    public function index(int $fileId): JSONResponse {
        $answer = $this->sounds->list((string)$this->userId, $fileId);
        return new JSONResponse($answer ?? [], $answer === null ? 404 : 200);
    }

    /** @param string $kind see Sound: 'recorded', 'import' or 'guess' */
    #[NoAdminRequired]
    public function add(int $fileId, int $soundId, string $kind = ''): JSONResponse {
        $known = ['recorded' => Sound::RECORDED, 'import' => Sound::IMPORTED, 'guess' => Sound::GUESSED][$kind] ?? null;
        if ($known === null) {
            return new JSONResponse([], 400);
        }
        return new JSONResponse([], $this->sounds->link((string)$this->userId, $fileId, $soundId, $known) ? 200 : 404);
    }
}
