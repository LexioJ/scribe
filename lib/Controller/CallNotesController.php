<?php
declare(strict_types=1);
namespace OCA\Scribe\Controller;

use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\Service\CallNotesService;
use OCA\Scribe\Service\NotesState;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Db\DoesNotExistException;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\Files\NotPermittedException;
use OCP\IRequest;

/** Several people work on the notes of a call. Whoever may not gets the same answer as if there were none. */
class CallNotesController extends Controller {
    public function __construct(
        IRequest $request,
        private CallNotesService $notes,
        private ITimeFactory $time,
        private ?string $userId,
    ) {
        parent::__construct(Application::APP_ID, $request);
    }

    /** I am writing down this call, and these people may work on it */
    #[NoAdminRequired]
    public function announce(string $token, int $fileId, int $elapsed, string $audience, bool $isFinished = false): JSONResponse {
        return $this->answer(fn (): JSONResponse => new JSONResponse(
            $this->notes->announce($token, (string)$this->userId, $fileId, $elapsed, $audience, $isFinished),
        ));
    }

    #[NoAdminRequired]
    public function remove(string $token, int $fileId): JSONResponse {
        $this->notes->remove($token, (string)$this->userId, $fileId);
        return new JSONResponse([]);
    }

    /** @param int $version the browser knows; without news there is no state in the answer */
    #[NoAdminRequired]
    public function read(int $id, int $version = 0): JSONResponse {
        return $this->answer(function () use ($id, $version): JSONResponse {
            $notes = $this->notes->read($id, (string)$this->userId);
            return new JSONResponse([
                'version' => $notes->getVersion(),
                'isRunning' => $notes->isRunning($this->time->getTime()),
            ] + ($notes->getVersion() === $version ? [] : ['state' => $notes->readState()]));
        });
    }

    #[NoAdminRequired]
    public function write(int $id, int $version, #[\SensitiveParameter] array $state): JSONResponse {
        $clean = NotesState::clean($state);
        if ($clean === null) {
            return new JSONResponse([], Http::STATUS_BAD_REQUEST);
        }
        return $this->answer(function () use ($id, $version, $clean): JSONResponse {
            if ($this->notes->write($id, (string)$this->userId, $version, $clean)) {
                return new JSONResponse(['version' => $version + 1]);
            }
            $current = $this->notes->read($id, (string)$this->userId);
            return new JSONResponse(['version' => $current->getVersion(), 'state' => $current->readState()], Http::STATUS_CONFLICT);
        });
    }

    #[NoAdminRequired]
    public function join(int $id): JSONResponse {
        return $this->answer(fn (): JSONResponse => new JSONResponse($this->notes->join($id, (string)$this->userId)));
    }

    /** @param callable(): JSONResponse $work */
    private function answer(callable $work): JSONResponse {
        try {
            return $work();
        } catch (DoesNotExistException) {
            return new JSONResponse([], Http::STATUS_NOT_FOUND);
        } catch (NotPermittedException) {
            return new JSONResponse([], Http::STATUS_FORBIDDEN);
        }
    }
}
