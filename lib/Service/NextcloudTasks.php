<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCP\IAppConfig;
use OCP\TaskProcessing\IManager;

/**
 * What administrators have to know about a task of Nextcloud if it does not work.
 *
 * Nextcloud remembers for a minute which tasks there are. Whoever has just switched one on was told that it is off, and
 * all test persons believed that their change was lost. So this also looks at what is chosen now.
 */
class NextcloudTasks {
    public function __construct(
        private IManager $taskManager,
        private IAppConfig $config,
    ) {}

    /** Whether it can be used at this moment */
    public function isReady(string $type): bool {
        return isset($this->taskManager->getAvailableTaskTypes()[$type]);
    }

    /**
     * @return 'ready'|'soon'|'off'|'missing' soon: Nextcloud has not noticed yet that it is there;
     *   off: switched off in the AI settings; missing: no app offers it
     */
    public function state(string $type): string {
        return match (true) {
            // Never remembered, unlike the list without those that are switched off
            !isset($this->taskManager->getAvailableTaskTypes(true)[$type]) => 'missing',
            $this->isSwitchedOff($type) => 'off',
            $this->isReady($type) => 'ready',
            default => 'soon',
        };
    }

    /** As Nextcloud reads it, see OC\TaskProcessing\Manager: what nobody has touched is on */
    public function isSwitchedOff(string $type): bool {
        $chosen = json_decode($this->config->getValueString('core', 'ai.taskprocessing_type_preferences', '', lazy: true), true);
        return is_array($chosen) && isset($chosen[$type]) && !$chosen[$type];
    }

    /** ID of the app's service the administrators have chosen for it. Nextcloud remembers that for three minutes, and in each process. */
    public function chosenProvider(string $type): ?string {
        $chosen = json_decode($this->config->getValueString('core', 'ai.taskprocessing_provider_preferences', '', lazy: true), true);
        return is_array($chosen) && is_string($chosen[$type] ?? null) ? $chosen[$type] : null;
    }
}
