<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\CallDocumentsService;
use OCA\Scribe\Service\ConfigService;
use OCA\Scribe\Service\Failure;
use OCA\Scribe\Service\JournalKeys;
use OCA\Scribe\Service\OfflineParts;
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
use Psr\Log\LoggerInterface;

class PageController extends Controller {
    public function __construct(
        IRequest $request,
        private RecorderPage $page,
        private CallDocumentsService $documents,
        private TextService $text,
        private IInitialState $initialState,
        private ConfigService $config,
        private JournalKeys $journalKeys,
        private OfflineParts $parts,
        private LoggerInterface $logger,
        private ?string $userId,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    #[NoAdminRequired]
    #[NoCSRFRequired]
    public function index(string $window = ''): TemplateResponse {
        // From our own manifest: no bar of Nextcloud, see src/window.css
        if ($window === 'own') {
            Util::addStyle(Application::APP_ID, 'scribe-window');
        }
        // Load main script using modern module loading
        Util::addScript(Application::APP_ID, 'scribe-main');
        Util::addStyle(Application::APP_ID, 'scribe-main');
        $this->page->prepare((string)$this->userId);
        $this->initialState->provideInitialState('callTranscripts', $this->documents->ownTranscripts((string)$this->userId));
        $this->initialState->provideInitialState('hasAi', $this->text->isReady());
        $this->initialState->provideInitialState('journal', $this->journal());
        $startsOffline = $this->config->getStartsOffline();
        $this->initialState->provideInitialState('offline', ['isOn' => $startsOffline, 'parts' => $startsOffline ? $this->parts->list() : ['all' => [], 'whisper' => []]]);

        // For the hidden main heading: without a title, a screen reader hears the name of the whole platform there
        $response = new TemplateResponse(Application::APP_ID, 'main', ['pageTitle' => 'Scribe']);

        // Modify CSP to allow WebSocket connection, module scripts, and WebAssembly
        $csp = new ContentSecurityPolicy();
        $csp->addAllowedScriptDomain('self');
        // Transformers.js requires wasm-unsafe-eval for WebAssembly module instantiation
        // Note: allowEvalWasm() adds 'wasm-unsafe-eval' to script-src directive
        $csp->allowEvalWasm(true);
        $this->page->allowSpeechServer($csp);
        // Recordings from before Scribe 1.5 have no list of places in them. The page makes one before it plays them, see webmIndex.js.
        $csp->addAllowedMediaDomain('blob:');
        $response->setContentSecurityPolicy($csp);

        // Nextcloud forbids the microphone to every page. Talk allows it everywhere, so a server with Talk does not show if this is missing.
        $policy = new FeaturePolicy();
        $policy->addAllowedMicrophoneDomain("'self'");
        $response->setFeaturePolicy($policy);

        return $response;
    }

    /** @return array{key: ?string, owner: ?string, keeps: bool} Without a key everything works as before, only nothing is kept in the browser. If it is switched off, what is already there can still be sent. */
    private function journal(): array {
        try {
            return [...$this->journalKeys->forBrowser((string)$this->userId), 'keeps' => $this->config->getKeepsUnsent()];
        } catch (\Throwable $e) {
            $this->logger->error('[Scribe] Recordings cannot be kept in the browser. ' . Failure::describe($e));
            return ['key' => null, 'owner' => null, 'keeps' => false];
        }
    }
}
