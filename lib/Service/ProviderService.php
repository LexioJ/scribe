<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use InvalidArgumentException;
use OCA\Scribe\AppInfo\Application;
use OCP\IConfig;

/**
 * The speech recognition engine the admin prefers.
 *
 * Audio stays in the browser or on the organisation's own server; cloud
 * engines are deliberately not supported.
 */
class ProviderService {
    public const PROVIDER_TRANSFORMERS = 'transformers';
    public const PROVIDER_WHISPERLIVEKIT = 'whisperlivekit';
    public const PROVIDER_WEBSPEECH = 'webspeech';

    private const VALID_PROVIDERS = [
        self::PROVIDER_TRANSFORMERS,
        self::PROVIDER_WHISPERLIVEKIT,
        self::PROVIDER_WEBSPEECH,
    ];

    public function __construct(
        private IConfig $config,
    ) {}

    public function getProvider(): string {
        $provider = $this->config->getAppValue(Application::APP_ID, 'provider', self::PROVIDER_TRANSFORMERS);
        return in_array($provider, self::VALID_PROVIDERS, true) ? $provider : self::PROVIDER_TRANSFORMERS;
    }

    /**
     * @throws InvalidArgumentException If the engine does not exist
     */
    public function setProvider(string $provider): void {
        if (!in_array($provider, self::VALID_PROVIDERS, true)) {
            throw new InvalidArgumentException('Unknown provider');
        }
        $this->config->setAppValue(Application::APP_ID, 'provider', $provider);
    }
}
