<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

/** Why a model could not be loaded, for the page of the administrators. It has a sentence for each of them. */
class ModelProblem extends \RuntimeException {
	/**
	 * @param 'space'|'storage'|'loading' $reason
	 * @param int|null $needed megabytes, for 'space'
	 * @param int|null $free megabytes
	 */
	public function __construct(
		public readonly string $reason,
		string $message,
		public readonly ?int $needed = null,
		public readonly ?int $free = null,
	) {
		parent::__construct($message);
	}
}
