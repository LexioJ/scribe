<?php
declare(strict_types=1);
namespace OCA\Scribe\Notification;

use OCA\Scribe\AppInfo\Application;
use OCP\IURLGenerator;
use OCP\L10N\IFactory;
use OCP\Notification\INotification;
use OCP\Notification\INotifier;
use OCP\Notification\UnknownNotificationException;

class Notifier implements INotifier {
    public function __construct(
        private IFactory $l10nFactory,
        private IURLGenerator $urlGenerator,
    ) {}

    public function getID(): string {
        return Application::APP_ID;
    }

    public function getName(): string {
        return 'Scribe';
    }

    public function prepare(INotification $notification, string $languageCode): INotification {
        if ($notification->getApp() !== Application::APP_ID) {
            throw new UnknownNotificationException();
        }
        $l = $this->l10nFactory->get(Application::APP_ID, $languageCode);
        $name = (string)($notification->getSubjectParameters()['name'] ?? '');
        $subject = match ($notification->getSubject()) {
            'improved' => $l->t('The improved transcript "%s" is ready', [$name]),
            'improvement_failed' => $l->t('The transcript "%s" could not be improved. The text from the recording is unchanged.', [$name]),
            'no_voice' => $l->t('No voice could be heard in the sound of "%s". The text from the recording is unchanged.', [$name]),
            'no_voice_import' => $l->t('No voice could be heard in the recording for "%s", so there is no text.', [$name]),
            'transcribed' => $l->t('The transcript "%s" is ready', [$name]),
            'service_off' => $l->t('The recording for "%s" could not be turned into text, because the speech service was switched off.', [$name]),
            'transcription_failed' => $l->t('The recording for "%s" could not be turned into text.', [$name]),
            default => throw new UnknownNotificationException(),
        };
        return $notification
            ->setParsedSubject($subject)
            ->setIcon($this->urlGenerator->getAbsoluteURL($this->urlGenerator->imagePath(Application::APP_ID, 'app-dark.svg')))
            ->setLink($this->urlGenerator->linkToRouteAbsolute('files.view.showFile', ['fileid' => $notification->getObjectId()]));
    }
}
