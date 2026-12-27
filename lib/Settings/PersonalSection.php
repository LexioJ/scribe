<?php
declare(strict_types=1);
namespace OCA\Scribe\Settings;

use OCP\IURLGenerator;
use OCP\IL10N;
use OCP\Settings\IIconSection;

class PersonalSection implements IIconSection {
	private IL10N $l;
	private IURLGenerator $url;

	public function __construct(IL10N $l, IURLGenerator $url) {
		$this->l = $l;
		$this->url = $url;
	}

	public function getID(): string {
		return 'scribe';
	}

	public function getName(): string {
		return $this->l->t('Scribe');
	}

	public function getPriority(): int {
		return 50;
	}

	public function getIcon(): string {
		return $this->url->imagePath('scribe', 'app-dark.svg');
	}
}
