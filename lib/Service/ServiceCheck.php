<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCP\Http\Client\IClientService;

/**
 * Tries an own server and says what is wrong with it: “check address and model” made people type the right key again.
 *
 * What the server itself says about it is never passed on, because it may repeat what was sent to it.
 */
class ServiceCheck {
    private const TIMEOUT_SECONDS = 10;
    /** Of curl: no valid certificate, or no encryption at all */
    private const CERTIFICATE_ERRORS = [35, 51, 53, 58, 59, 60, 77, 80, 83];
    private const TIMEOUT_ERROR = 28;

    public function __construct(
        private ServiceSettings $settings,
        private IClientService $clientService,
    ) {}

    /**
     * @param string $task As in ServiceSettings
     * @param callable(): void $ask Throws if there is no usable answer. Code of the exception: the status, 0 without an answer
     * @return array{works: bool, problem?: 'key'|'model'|'notFound'|'away'|'slow'|'certificate'|'status'|'answer', status?: int}
     *   notFound: the address or the model; status: any other error; answer: something else than expected
     */
    public function run(string $task, callable $ask): array {
        try {
            $ask();
            return ['works' => true];
        } catch (\Throwable $e) {
            $status = $e->getCode();
            $problem = match (true) {
                in_array($status, [401, 403], true) => 'key',
                $status === 404 => $this->isModelUnknown($task) ? 'model' : 'notFound',
                in_array($status, [400, 422], true) && $this->isModelUnknown($task) => 'model',
                $status === 200 => 'answer',
                // Redirections are not followed: the text goes where the administrators want it, and nowhere else
                is_int($status) && $status >= 300 && $status < 400 => 'notFound',
                is_int($status) && $status >= 400 => 'status',
                default => $this->explainSilence($e),
            };
            return ['works' => false, 'problem' => $problem, ...($problem === 'status' ? ['status' => $status] : [])];
        }
    }

    private function explainSilence(\Throwable $e): string {
        $error = preg_match('/cURL error (\d+)/', $e->getMessage(), $match) ? (int)$match[1] : 0;
        return match (true) {
            $error === self::TIMEOUT_ERROR => 'slow',
            in_array($error, self::CERTIFICATE_ERRORS, true) => 'certificate',
            default => 'away',
        };
    }

    /** Only if the server has a list, and the model is not on it */
    private function isModelUnknown(string $task): bool {
        $settings = $this->settings->read($task, ServiceSettings::OFF);
        $key = $this->settings->key($task);
        try {
            $response = $this->clientService->newClient()->get($settings['url'] . '/models', [
                'headers' => $key === '' ? [] : ['Authorization' => 'Bearer ' . $key],
                'timeout' => self::TIMEOUT_SECONDS,
                'http_errors' => false,
                'allow_redirects' => false,
                'nextcloud' => ['allow_local_address' => true],
            ]);
            $list = $response->getStatusCode() === 200 ? json_decode((string)$response->getBody(), true)['data'] ?? null : null;
        } catch (\Throwable) {
            return false;
        }
        $names = is_array($list) ? array_filter(array_column($list, 'id'), is_string(...)) : [];
        // Ollama calls "gemma4" "gemma4:latest"
        return $names !== [] && array_intersect([$settings['model'], $settings['model'] . ':latest'], $names) === [];
    }
}
