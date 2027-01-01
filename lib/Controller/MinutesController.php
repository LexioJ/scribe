<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\CallDocumentsService;
use OCA\Scribe\Service\ConfigService;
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
        private ConfigService $config,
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
     * @param string $attempt The page keeps it as long as nobody has answered. If this very try has made a document already, that one counts.
     */
    #[NoAdminRequired]
    public function create(int $fileId, string $template, #[\SensitiveParameter] string $name, #[\SensitiveParameter] array $values, string $attempt = ''): JSONResponse {
        try {
            $home = $this->rootFolder->getUserFolder((string)$this->userId);
            $transcript = $home->getFirstNodeById($fileId);
            if (!$transcript instanceof File) {
                return new JSONResponse([], 404);
            }
            $isKey = preg_match('/^[a-z0-9]{16,64}$/', $attempt) === 1;
            $file = $isKey ? $home->getFirstNodeById($this->config->minutesOf((string)$this->userId, $attempt)) : null;
            if (!$file instanceof File) {
                $document = $this->templates->fill($template, array_map('strval', array_filter($values, 'is_scalar')));
                $folder = $transcript->getParent();
                $file = $folder->newFile($folder->getNonExistingName($name . '.docx'), $document);
                if ($isKey) {
                    $this->config->rememberMinutes((string)$this->userId, $attempt, $file->getId());
                }
            }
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
