<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\CallDocumentsService;
use OCA\Scribe\Service\RecorderPage;
use OCA\Scribe\Service\TextService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\FeaturePolicy;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\AppFramework\Services\IInitialState;
use OCP\IRequest;
use OCP\Util;

class PageController extends Controller {
    public function __construct(
        IRequest $request,
        private RecorderPage $page,
        private CallDocumentsService $documents,
        private TextService $text,
        private IInitialState $initialState,
        private ?string $userId,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    #[NoAdminRequired]
    #[NoCSRFRequired]
    public function index(): TemplateResponse {
        // Load main script using modern module loading
        Util::addScript(Application::APP_ID, 'scribe-main');
        Util::addStyle(Application::APP_ID, 'scribe-main');
        $this->page->prepare((string)$this->userId);
        $this->initialState->provideInitialState('callTranscripts', $this->documents->ownTranscripts((string)$this->userId));
        $this->initialState->provideInitialState('hasAi', $this->text->isReady());

        // For the hidden main heading: without a title, a screen reader hears the name of the whole platform there
        $response = new TemplateResponse(Application::APP_ID, 'main', ['pageTitle' => 'Scribe']);

        // Modify CSP to allow WebSocket connection, module scripts, and WebAssembly
        $csp = new ContentSecurityPolicy();
        $csp->addAllowedScriptDomain('self');
        // Transformers.js requires wasm-unsafe-eval for WebAssembly module instantiation
        // Note: allowEvalWasm() adds 'wasm-unsafe-eval' to script-src directive
        $csp->allowEvalWasm(true);
        $this->page->allowSpeechServer($csp);
        $response->setContentSecurityPolicy($csp);

        // Nextcloud forbids the microphone to every page. Talk allows it everywhere, so a server with Talk does not show if this is missing.
        $policy = new FeaturePolicy();
        $policy->addAllowedMicrophoneDomain("'self'");
        $response->setFeaturePolicy($policy);

        return $response;
    }
}
