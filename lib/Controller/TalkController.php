<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\CallDocumentsService;
use OCA\Scribe\Service\CallNotesService;
use OCA\Scribe\Service\TalkRooms;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;
use OCP\TaskProcessing\IManager;
use OCP\TaskProcessing\TaskTypes\TextToText;

/** What the browser needs to know about a conversation, and what Talk's own API does not tell. */
class TalkController extends Controller {
    public function __construct(
        IRequest $request,
        private TalkRooms $rooms,
        private CallNotesService $notes,
        private CallDocumentsService $documents,
        private IManager $taskManager,
        private ?string $userId,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    /**
     * hasAi: whether there is an AI; summaryBot: the name of the Call Summary Bot if it
     * listens here; transcript: of somebody else in this call, see CallNotesService::findRunning().
     *
     * Only for moderators, and for those who work on the notes. Everybody else only gets
     * to know that there is nothing for them.
     */
    #[NoAdminRequired]
    public function show(string $token): JSONResponse {
        $userId = (string)$this->userId;
        $role = $this->rooms->roleOf($token, $userId);
        $transcript = $role === null ? null : $this->notes->findRunning($token, $userId);
        $isInvolved = $role === TalkRooms::MODERATOR
            || ($role !== null && ($transcript !== null || $this->notes->isHelping($token, $userId)));
        return new JSONResponse([
            'hasAi' => $isInvolved && isset($this->taskManager->getAvailableTaskTypes()[TextToText::ID]),
            'summaryBot' => $isInvolved ? $this->rooms->findSummaryBot($token) : null,
            'transcript' => $transcript,
        ]);
    }

    /** The transcripts and minutes of a conversation, some calls at a time, see CallDocumentsService::list() */
    #[NoAdminRequired]
    public function transcripts(string $token, int $offset = 0): JSONResponse {
        return new JSONResponse($this->documents->list($token, (string)$this->userId, max(0, $offset)));
    }
}
