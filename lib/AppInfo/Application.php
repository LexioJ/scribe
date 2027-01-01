<?php

declare(strict_types=1);

namespace OCA\Scribe\AppInfo;

use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;

class Application extends App implements IBootstrap {
    public const APP_ID = 'scribe';

    public function __construct(array $urlParams = []) {
        parent::__construct(self::APP_ID, $urlParams);
    }

    public function register(IRegistrationContext $context): void {
        $context->registerMiddleware(\OCA\Scribe\Middleware\FailureMiddleware::class);
        $context->registerMiddleware(\OCA\Scribe\Middleware\ManifestMiddleware::class);
        $context->registerNotifierService(\OCA\Scribe\Notification\Notifier::class);
        $context->registerEventListener(\OCP\User\Events\UserDeletedEvent::class, \OCA\Scribe\Listener\UserDeletedListener::class);
        $context->registerEventListener(\OCP\AppFramework\Http\Events\BeforeTemplateRenderedEvent::class, \OCA\Scribe\Listener\TalkPageListener::class);
        $context->registerEventListener(\OCP\AppFramework\Http\Events\BeforeTemplateRenderedEvent::class, \OCA\Scribe\Listener\NoWorkerListener::class);
        $context->registerEventListener(\OCP\AppFramework\Http\Events\BeforeTemplateRenderedEvent::class, \OCA\Scribe\Listener\KeyListener::class);
        $context->registerEventListener(\OCP\AppFramework\Http\Events\BeforeLoginTemplateRenderedEvent::class, \OCA\Scribe\Listener\KeyListener::class);
        $context->registerEventListener(\OCP\Files\Cache\CacheEntriesRemovedEvent::class, \OCA\Scribe\Listener\FilesRemovedListener::class);
        // Always there, also while another AI is chosen: Nextcloud remembers the list of tasks for a while
        $context->registerTaskProcessingTaskType(\OCA\Scribe\TaskProcessing\OwnServerTaskType::class);
        $context->registerTaskProcessingProvider(\OCA\Scribe\TaskProcessing\OwnServerProvider::class);
        // Only a name, so it does no harm without Talk
        $context->registerEventListener(\OCA\Talk\Events\RoomDeletedEvent::class, \OCA\Scribe\Listener\ConversationDeletedListener::class);

        // Register validator services
        $context->registerService(\OCA\Scribe\Service\PathValidator::class, function ($c) {
            return new \OCA\Scribe\Service\PathValidator();
        });

        $context->registerService(\OCA\Scribe\Service\URLValidator::class, function ($c) {
            return new \OCA\Scribe\Service\URLValidator();
        });

        // Register ProviderService
        $context->registerService(\OCA\Scribe\Service\ProviderService::class, function ($c) {
            return new \OCA\Scribe\Service\ProviderService(
                $c->query(\OCP\IConfig::class)
            );
        });

        // Register ModelService
        $context->registerService(\OCA\Scribe\Service\ModelService::class, function ($c) {
            return new \OCA\Scribe\Service\ModelService(
                $c->query(\OCP\Files\IAppData::class),
                $c->query(\Psr\Log\LoggerInterface::class),
                $c->query(\OCP\ITempManager::class),
                $c->query(\OCP\IConfig::class)
            );
        });
    }

    public function boot(IBootContext $context): void {
        // Initial state is provided in PageController when the page loads
        // This is the standard Nextcloud pattern and ensures user context is available
    }
}
