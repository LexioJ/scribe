<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use InvalidArgumentException;
use OCA\Scribe\AppInfo\Application;
use OCP\IAppConfig;

/**
 * Which service the admin has chosen for a task: none, one of Nextcloud, or an own server with the OpenAI interface.
 * The same rules for speech ("speech_…") and texts ("text_…").
 */
class ServiceSettings {
    public const OFF = 'off';
    /** What other apps offer in Nextcloud */
    public const NEXTCLOUD = 'nextcloud';
    /** An OpenAI-compatible server */
    public const SERVER = 'server';

    public function __construct(
        private IAppConfig $config,
    ) {}

    /**
     * @param string $default Source as long as nobody has chosen one
     * @return array{source: string, url: string, model: string, hasKey: bool}
     */
    public function read(string $task, string $default): array {
        return [
            'source' => $this->config->getValueString(Application::APP_ID, "{$task}_source", $default),
            'url' => $this->config->getValueString(Application::APP_ID, "{$task}_url"),
            'model' => $this->config->getValueString(Application::APP_ID, "{$task}_model"),
            'hasKey' => $this->key($task) !== '',
        ];
    }

    /**
     * As they are now. Nextcloud reads settings once for each process, and a worker for AI tasks lives for minutes (All-in-One: 5) or for
     * ever. Without this it goes on sending to an address, with a key, that the administrators have replaced or switched off.
     *
     * Ask right before every request that takes a text or a sound along. It costs one or two queries, also for the other apps in this process.
     */
    public function refresh(): void {
        $this->config->clearCache();
    }

    /** Never sent to a browser */
    public function key(string $task): string {
        return $this->config->getValueString(Application::APP_ID, "{$task}_key");
    }

    /**
     * Change one or more settings; omitted ones stay as they are.
     *
     * @param string $endpoint Accepted at the end of the address, for example "/audio/transcriptions"
     * @throws InvalidArgumentException
     */
    public function update(string $task, string $endpoint, ?string $source, ?string $url, ?string $model, #[\SensitiveParameter] ?string $key): void {
        if ($source !== null && !in_array($source, [self::OFF, self::NEXTCLOUD, self::SERVER], true)) {
            throw new InvalidArgumentException('Unknown source');
        }
        if ($url !== null) {
            $url = $this->validateUrl($url, $endpoint);
            $current = $this->config->getValueString(Application::APP_ID, "{$task}_url");
            // A stored key must not be sent to an address it was not entered for
            if ($key === null && $this->origin($url) !== $this->origin($current)) {
                $key = '';
            }
            $this->config->setValueString(Application::APP_ID, "{$task}_url", $url);
        }
        if ($model !== null) {
            $this->config->setValueString(Application::APP_ID, "{$task}_model", mb_substr(trim($model), 0, 200));
        }
        if ($key !== null) {
            // Sensitive values are encrypted in the database
            $this->config->setValueString(Application::APP_ID, "{$task}_key", trim($key), sensitive: true);
        }
        if ($source !== null) {
            $this->config->setValueString(Application::APP_ID, "{$task}_source", $source);
        }
    }

    private function origin(string $url): string {
        $parts = parse_url($url) ?: [];
        return implode(':', [$parts['scheme'] ?? '', $parts['host'] ?? '', $parts['port'] ?? '']);
    }

    /** @return string Without a slash at the end, always with the version */
    private function validateUrl(string $url, string $endpoint): string {
        $url = rtrim(trim($url), '/');
        if ($url === '') {
            return '';
        }
        $parts = parse_url($url);
        if (!filter_var($url, FILTER_VALIDATE_URL) || !in_array($parts['scheme'] ?? '', ['http', 'https'], true)
            || isset($parts['user']) || isset($parts['query']) || isset($parts['fragment'])) {
            throw new InvalidArgumentException('Invalid address');
        }
        $url = str_ends_with($url, $endpoint) ? substr($url, 0, -strlen($endpoint)) : $url;
        return preg_match('#/v\d+$#', $url) ? $url : $url . '/v1';
    }
}
