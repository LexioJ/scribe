<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use InvalidArgumentException;
use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\TemplateService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\DataDownloadResponse;
use OCP\AppFramework\Http\JSONResponse;
use OCP\Files\NotFoundException;
use OCP\IRequest;
use OCP\TaskProcessing\IManager;
use OCP\TaskProcessing\TaskTypes\TextToText;

/**
 * Word templates for minutes. Without #[NoAdminRequired] a method is for
 * admins only.
 */
class TemplateController extends Controller {
    private const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

    public function __construct(
        IRequest $request,
        private TemplateService $templates,
        private IManager $taskManager,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    /** Templates, and whether an AI can fill them for this user */
    #[NoAdminRequired]
    public function index(): JSONResponse {
        return new JSONResponse([
            'templates' => $this->templates->list(),
            'hasAi' => isset($this->taskManager->getAvailableTaskTypes()[TextToText::ID]),
        ]);
    }

    public function add(): JSONResponse {
        $file = $this->request->getUploadedFile('template');
        if (!is_array($file) || $file['error'] !== UPLOAD_ERR_OK) {
            return new JSONResponse(['reason' => 'upload'], 400);
        }
        try {
            $this->templates->add($file['name'], (string)file_get_contents($file['tmp_name']));
        } catch (InvalidArgumentException $e) {
            return new JSONResponse(['reason' => $e->getMessage()], 400);
        }
        return $this->index();
    }

    public function delete(string $id): JSONResponse {
        try {
            $this->templates->delete($id);
        } catch (NotFoundException) {
            return new JSONResponse([], 404);
        }
        return $this->index();
    }

    /** Download a template, e.g. the example as a starting point for an own one */
    #[NoCSRFRequired]
    public function download(string $id): DataDownloadResponse|JSONResponse {
        try {
            return new DataDownloadResponse($this->templates->content($id), $this->templates->fileName($id), self::WORD);
        } catch (NotFoundException) {
            return new JSONResponse([], 404);
        }
    }
}
