<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use InvalidArgumentException;
use OCA\Scribe\AppInfo\Application;
use OCA\Scribe\TaskProcessing\OwnServerTaskType;
use OCP\Http\Client\IClientService;
use OCP\TaskProcessing\IManager;
use OCP\TaskProcessing\Task;
use OCP\TaskProcessing\TaskTypes\TextToText;
use RuntimeException;

/**
 * The AI that writes texts, as the admin has chosen it: minutes, suggestions during a call, tidied dictations.
 *
 * Both ways are tasks of Nextcloud's TaskProcessing. So they run in the background, only the person who has asked can
 * read the answer, and the browser and CleanUpAiTasks delete them in the same way.
 */
class TextService {
    private const TASK = 'text';
    private const ENDPOINT = '/chat/completions';
    /** A small server may need minutes for a long conversation */
    private const TIMEOUT_SECONDS = 1800;
    private const CHECK_TIMEOUT_SECONDS = 60;
    /** How often to look whether somebody is still waiting for the answer */
    private const LOOK_EVERY_SECONDS = 5;

    public function __construct(
        private ServiceSettings $settings,
        private IClientService $clientService,
        private IManager $taskManager,
        private NextcloudTasks $tasks,
        private ServiceCheck $serviceCheck,
    ) {}

    /** @return array{source: string, url: string, model: string, hasKey: bool} */
    public function getSettings(): array {
        // As it was before there was a choice
        return $this->settings->read(self::TASK, ServiceSettings::NEXTCLOUD);
    }

    /**
     * Change one or more settings; omitted ones stay as they are.
     *
     * @throws InvalidArgumentException
     */
    public function updateSettings(?string $source, ?string $url, ?string $model, #[\SensitiveParameter] ?string $key): void {
        $before = $this->getSettings()['source'];
        $this->settings->update(self::TASK, self::ENDPOINT, $source, $url, $model, $key);
        if ($this->getSettings()['source'] !== $before) {
            $this->cancelTasks();
        }
    }

    /** What still waits would go to the AI of before: Nextcloud does not know what is chosen here. The browser says that there is no answer, and deletes the task. */
    private function cancelTasks(): void {
        foreach ([Task::STATUS_SCHEDULED, Task::STATUS_RUNNING] as $status) {
            // Without a user: the tasks of everybody
            foreach ($this->taskManager->getTasks('', appId: Application::APP_ID, status: $status) as $task) {
                try {
                    $this->taskManager->cancelTask((int)$task->getId());
                } catch (\Throwable) {
                    // Deleted in this moment
                }
            }
        }
    }

    /** Whether there is an AI for the current user */
    public function isReady(): bool {
        return $this->taskType() !== null;
    }

    /** @return 'ready'|'soon'|'off'|'missing' see NextcloudTasks */
    public function nextcloudState(): string {
        return $this->tasks->state(TextToText::ID);
    }

    /**
     * Ask the AI. The answer comes later, see useAiTask.js.
     *
     * @return Task|null null if there is no AI
     * @throws \OCP\TaskProcessing\Exception\Exception
     */
    public function schedule(#[\SensitiveParameter] string $input, string $userId): ?Task {
        $type = $this->taskType();
        if ($type === null) {
            return null;
        }
        $task = new Task($type, ['input' => $input], Application::APP_ID, $userId);
        $this->taskManager->scheduleTask($task);
        return $task;
    }

    private function taskType(): ?string {
        $settings = $this->getSettings();
        $type = match ($settings['source']) {
            ServiceSettings::SERVER => $settings['url'] === '' ? null : OwnServerTaskType::ID,
            ServiceSettings::NEXTCLOUD => TextToText::ID,
            default => null,
        };
        return $type !== null && $this->tasks->isReady($type) ? $type : null;
    }

    /**
     * A short question to the own server.
     *
     * @return array{works: bool, problem?: string, status?: int} see ServiceCheck
     */
    public function check(): array {
        return $this->serviceCheck->run(self::TASK, fn () => $this->askServer('Answer with the word OK.', fn (): bool => true, self::CHECK_TIMEOUT_SECONDS));
    }

    /**
     * Let the own server answer. Only for background jobs, it takes as long as the AI needs.
     *
     * Nextcloud writes the arguments of functions into its log when something fails. So the text is marked as sensitive, and
     * errors go on without the ones they come from. What a server says about an error may repeat the text as well.
     *
     * @param callable(): bool $isWanted Whether somebody still waits for the answer
     * @return string|null null if nobody does
     * @throws RuntimeException
     */
    public function askServer(#[\SensitiveParameter] string $input, callable $isWanted, int $timeout = self::TIMEOUT_SECONDS): ?string {
        // The administrators may have chosen something else since the task was made, or since this process has begun
        $this->settings->refresh();
        $settings = $this->getSettings();
        if ($settings['source'] !== ServiceSettings::SERVER || $settings['url'] === '') {
            throw new RuntimeException('No server for texts is set up');
        }
        $key = $this->settings->key(self::TASK);
        $isLeft = false;
        $lookAgainAt = time() + self::LOOK_EVERY_SECONDS;
        try {
            $response = $this->clientService->newClient()->post($settings['url'] . self::ENDPOINT, [
                'headers' => $key === '' ? [] : ['Authorization' => 'Bearer ' . $key],
                'json' => [
                    ...($settings['model'] === '' ? [] : ['model' => $settings['model']]),
                    'messages' => [['role' => 'user', 'content' => $input]],
                ],
                'timeout' => $timeout,
                'http_errors' => false,
                // The text goes to the address the admin has entered, not to another one
                'allow_redirects' => false,
                // Set by the admin, usually a server in the same network
                'nextcloud' => ['allow_local_address' => true],
                // Hang up if nobody waits any more. An exception in Guzzle's own "progress" does not end the request.
                'curl' => [
                    CURLOPT_NOPROGRESS => false,
                    CURLOPT_XFERINFOFUNCTION => function () use ($isWanted, &$isLeft, &$lookAgainAt): int {
                        if (!$isLeft && time() >= $lookAgainAt) {
                            $lookAgainAt = time() + self::LOOK_EVERY_SECONDS;
                            $isLeft = !$isWanted();
                        }
                        return $isLeft ? 1 : 0;
                    },
                ],
            ]);
            $status = $response->getStatusCode();
            $data = $status === 200 ? json_decode((string)$response->getBody(), true) : null;
        } catch (\Throwable $e) {
            if ($isLeft) {
                return null;
            }
            // No previous exception, see above. The number says why.
            $reason = preg_match('/cURL error \d+/', $e->getMessage(), $match) ? " ($match[0])" : '';
            throw new RuntimeException('The server for texts could not be reached: ' . get_class($e) . $reason);
        }
        $choice = $data['choices'][0] ?? null;
        $content = $choice['message']['content'] ?? null;
        if (!is_string($content)) {
            throw new RuntimeException("The server for texts answered with status $status and no usable text", $status);
        }
        // Otherwise the end is missing, and nobody notices
        if (($choice['finish_reason'] ?? null) === 'length') {
            throw new RuntimeException('The server for texts has cut off its answer: its limit for tokens is too low', $status);
        }
        // What a model has thought before does not belong to the answer
        $answer = trim((string)preg_replace('#^\s*(?:<think>)?.*?</think>#s', '', $content));
        if ($answer === '') {
            throw new RuntimeException('The server for texts returned an empty answer', $status);
        }
        return $answer;
    }
}
