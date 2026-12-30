<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\Failure;
use OCA\Scribe\Service\TextService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;
use OCP\TaskProcessing\Exception\Exception;
use Psr\Log\LoggerInterface;

/** Starts a task for the AI. Which one it is, the admin has decided. The browser fetches the answer from Nextcloud's own API and deletes the task there. */
class AiTaskController extends Controller {
    public function __construct(
        IRequest $request,
        private TextService $text,
        private LoggerInterface $logger,
        private ?string $userId,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    /** As many as Nextcloud allows for tasks of the AI */
    #[NoAdminRequired]
    #[UserRateLimit(limit: 20, period: 120)]
    public function create(#[\SensitiveParameter] string $input): JSONResponse {
        try {
            $task = $this->text->schedule($input, (string)$this->userId);
        } catch (Exception) {
            // Too long, or not for guests
            return new JSONResponse([], 400);
        } catch (\Throwable $e) {
            // Nextcloud would write the text into its log, together with the error
            $this->logger->error('[Scribe] Could not start a task for the AI: ' . Failure::describe($e));
            return new JSONResponse([], 500);
        }
        return $task === null ? new JSONResponse([], 409) : new JSONResponse(['id' => $task->getId()], 201);
    }
}
