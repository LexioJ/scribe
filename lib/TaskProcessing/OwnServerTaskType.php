<?php
declare(strict_types=1);
namespace OCA\Scribe\TaskProcessing;

use OCA\Scribe\AppInfo\Application;
use OCP\L10N\IFactory;
use OCP\TaskProcessing\EShapeType;
use OCP\TaskProcessing\IInternalTaskType;
use OCP\TaskProcessing\ShapeDescriptor;

/** Texts for Scribe from the server in its settings. "Internal": not shown in the Assistant. */
class OwnServerTaskType implements IInternalTaskType {
    public const ID = 'scribe:text';

    public function __construct(
        private IFactory $l10nFactory,
    ) {}

    public function getName(): string {
        return $this->l()->t('Texts for Scribe');
    }

    public function getDescription(): string {
        return $this->l()->t('Asks the server that is entered in the settings of Scribe.');
    }

    public function getId(): string {
        return self::ID;
    }

    public function getInputShape(): array {
        return ['input' => new ShapeDescriptor($this->l()->t('Request'), '', EShapeType::Text)];
    }

    public function getOutputShape(): array {
        return ['output' => new ShapeDescriptor($this->l()->t('Answer'), '', EShapeType::Text)];
    }

    private function l(): \OCP\IL10N {
        return $this->l10nFactory->get(Application::APP_ID);
    }
}
