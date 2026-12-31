<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use RuntimeException;

/** The administrators have switched the service off, or chosen another one, while something was waiting for it. Nothing was sent. */
class ServiceOffException extends RuntimeException {}
