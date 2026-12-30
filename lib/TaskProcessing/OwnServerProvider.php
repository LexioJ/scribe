<?php
declare(strict_types=1);
namespace OCA\Scribe\TaskProcessing;

use OCA\Scribe\Service\Failure;
use OCA\Scribe\Service\TextService;
use OCP\TaskProcessing\Exception\NotFoundException;
use OCP\TaskProcessing\Exception\ProcessingException;
use OCP\TaskProcessing\ISynchronousProvider;

/** Answers with the server that the admin has entered in the settings of Scribe */
class OwnServerProvider implements ISynchronousProvider {
    private const EXPECTED_SECONDS = 60;

    public function __construct(
        private TextService $text,
    ) {}

    public function getId(): string {
        return 'scribe-own-server';
    }

    public function getName(): string {
        return 'Scribe';
    }

    public function getTaskTypeId(): string {
        return OwnServerTaskType::ID;
    }

    public function getExpectedRuntime(): int {
        return self::EXPECTED_SECONDS;
    }

    /** @throws ProcessingException Without the text, see TextService::askServer() */
    public function process(?string $userId, #[\SensitiveParameter] array $input, callable $reportProgress): array {
        $isWanted = function () use ($reportProgress): bool {
            try {
                return $reportProgress(0.5) !== false;
            } catch (NotFoundException) {
                return false; // the browser has deleted the task
            }
        };
        try {
            $answer = $this->text->askServer((string)($input['input'] ?? ''), $isWanted);
        } catch (\Throwable $e) {
            // Nextcloud stores the message, and writes it into its log. Only our own ones are certain to say nothing else.
            throw new ProcessingException(get_class($e) === \RuntimeException::class ? $e->getMessage() : Failure::describe($e));
        }
        // Nextcloud cannot store the answer for a deleted task, and would write it into the log then
        return ['output' => $answer !== null && $isWanted() ? $answer : ''];
    }

    public function getInputShapeEnumValues(): array {
        return [];
    }

    public function getInputShapeDefaults(): array {
        return [];
    }

    public function getOptionalInputShape(): array {
        return [];
    }

    public function getOptionalInputShapeEnumValues(): array {
        return [];
    }

    public function getOptionalInputShapeDefaults(): array {
        return [];
    }

    public function getOutputShapeEnumValues(): array {
        return [];
    }

    public function getOptionalOutputShape(): array {
        return [];
    }

    public function getOptionalOutputShapeEnumValues(): array {
        return [];
    }
}
