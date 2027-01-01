<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\ConfigService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\IRequest;

/** The worker that opens Scribe without a connection, see src/offlineWorker.js */
class WorkerController extends Controller {
    public function __construct(IRequest $request, private ConfigService $config, private string $folder = __DIR__ . '/../../js/') {
        parent::__construct(Application::APP_ID, $request);
    }

    /**
     * It lies beside the page, "…/apps/scribe/worker", so it can only ever reach the pages of Scribe. The same for everybody, and
     * also for browsers in which nobody is signed in any more: one that is switched off has to go there as well.
     */
    #[PublicPage]
    #[NoCSRFRequired]
    public function script(): DataDisplayResponse {
        $file = $this->config->getStartsOffline() ? 'scribe-offline.js' : 'scribe-offline-off.js';
        $response = new DataDisplayResponse((string)file_get_contents($this->folder . $file), 200, [
            'Content-Type' => 'application/javascript; charset=utf-8',
            // Looked at with every visit
            'Cache-Control' => 'no-cache',
        ]);
        $csp = new ContentSecurityPolicy();
        $csp->addAllowedConnectDomain("'self'");
        $response->setContentSecurityPolicy($csp);
        return $response;
    }
}
