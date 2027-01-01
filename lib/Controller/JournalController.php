<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\JournalKeys;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;

/** Recordings that still wait in the browser, see JournalKeys */
class JournalController extends Controller {
    public function __construct(IRequest $request, private JournalKeys $keys, private ?string $userId) {
        parent::__construct(Application::APP_ID, $request);
    }

    /** The key of one recording, for whoever has made it */
    #[NoAdminRequired]
    public function open(string $locked): JSONResponse {
        $key = $this->userId === null ? null : $this->keys->open($this->userId, $locked);
        $response = $key === null ? new JSONResponse([], Http::STATUS_NOT_FOUND) : new JSONResponse(['key' => $key]);
        $response->addHeader('Cache-Control', 'no-store');
        return $response;
    }
}
