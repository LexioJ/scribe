<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\CallDocumentsService;
use OCA\Scribe\Service\TemplateService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\Files\File;
use OCP\Files\InvalidPathException;
use OCP\Files\IRootFolder;
use OCP\Files\NotFoundException;
use OCP\Files\NotPermittedException;
use OCP\IRequest;

class MinutesController extends Controller {
    public function __construct(
        IRequest $request,
        private TemplateService $templates,
        private CallDocumentsService $documents,
        private IRootFolder $rootFolder,
        private ?string $userId,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    /**
     * Fill a template and store the document next to the transcript. For the transcript of a
     * call, the answer names the conversation, so that the minutes can be posted there.
     *
     * @param int $fileId The transcript
     * @param string $name File name without extension
     * @param array<string, mixed> $values Text by placeholder name
     */
    #[NoAdminRequired]
    public function create(int $fileId, string $template, #[\SensitiveParameter] string $name, #[\SensitiveParameter] array $values): JSONResponse {
        try {
            $home = $this->rootFolder->getUserFolder((string)$this->userId);
            $transcript = $home->getFirstNodeById($fileId);
            if (!$transcript instanceof File) {
                return new JSONResponse([], 404);
            }
            $document = $this->templates->fill($template, array_map('strval', array_filter($values, 'is_scalar')));
            $folder = $transcript->getParent();
            $file = $folder->newFile($folder->getNonExistingName($name . '.docx'), $document);
        } catch (NotFoundException) {
            return new JSONResponse([], 404);
        } catch (InvalidPathException) {
            return new JSONResponse([], 400);
        } catch (NotPermittedException) {
            return new JSONResponse([], 403);
        }
        return new JSONResponse([
            'fileId' => $file->getId(),
            'name' => $file->getName(),
            'path' => ltrim((string)$home->getRelativePath($file->getPath()), '/'),
            'conversation' => $this->documents->addMinutes((string)$this->userId, $fileId, $file->getId()),
        ], 201);
    }
}
