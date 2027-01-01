<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;

/** For a page that is still open after its session has ended, see src/utils/session.js */
class SessionController extends Controller {
    public function __construct(IRequest $request, private ?string $userId) {
        parent::__construct(Application::APP_ID, $request);
    }

    /**
     * Who is signed in by now in this browser; everybody only gets to know their own name.
     *
     * Not the header X-User-Id: browsers read a letter like "ö" wrong there, and a server in between may leave it out. Public,
     * because it must not answer with 401: a script of Nextcloud would empty the storage of the browser then.
     */
    #[PublicPage]
    #[NoCSRFRequired]
    public function who(): JSONResponse {
        $response = new JSONResponse(['user' => $this->userId]);
        $response->addHeader('Cache-Control', 'no-store');
        return $response;
    }
}
