<?php
declare(strict_types=1);
namespace OCA\Scribe\Db;

use OCP\AppFramework\Db\Entity;
use OCP\DB\Types;

/**
 * The transcript of a call, and what those who work on it share beside the document.
 * Deleted after a day.
 *
 * @method string getToken()
 * @method void setToken(string $token)
 * @method string getUserId()
 * @method void setUserId(string $userId)
 * @method int getFileId()
 * @method void setFileId(int $fileId)
 * @method string getAudience()
 * @method void setAudience(string $audience)
 * @method int getVersion()
 * @method void setVersion(int $version)
 * @method string|null getState()
 * @method void setState(?string $state)
 * @method string|null getHelpers()
 * @method void setHelpers(?string $helpers)
 * @method int getStarted()
 * @method void setStarted(int $started)
 * @method int getUpdated()
 * @method void setUpdated(int $updated)
 * @method int|null getEnded()
 * @method void setEnded(?int $ended)
 * @method int getCreated()
 * @method void setCreated(int $created)
 */
class CallNotes extends Entity {
    /** Only whoever started the transcript works on it. Nothing about the notes is stored then. */
    public const NOBODY = 'none';
    public const MODERATORS = 'moderators';
    public const EVERYBODY = 'all';
    /** From few people to many */
    public const AUDIENCES = [self::NOBODY, self::MODERATORS, self::EVERYBODY];

    /** The browser reports every 30 seconds */
    private const SILENT_AFTER_SECONDS = 100;

    protected string $token = '';
    protected string $userId = '';
    protected int $fileId = 0;
    protected string $audience = ''; // Entity does not store what equals its default
    protected int $version = 1;
    protected ?string $state = null;
    protected ?string $helpers = null;
    protected int $started = 0;
    protected int $updated = 0;
    protected ?int $ended = null;
    protected int $created = 0;

    public function __construct() {
        $this->addType('fileId', Types::BIGINT);
        $this->addType('version', Types::INTEGER);
        $this->addType('started', Types::BIGINT);
        $this->addType('updated', Types::BIGINT);
        $this->addType('ended', Types::BIGINT);
        $this->addType('created', Types::BIGINT);
    }

    /** @return array|null null as long as nobody has shared anything */
    public function readState(): ?array {
        return json_decode($this->getState() ?? 'null', true);
    }

    /** @return array<string, list<string>> who has joined → the shares Scribe has made for them, so that they can edit the document */
    public function readHelpers(): array {
        return json_decode($this->getHelpers() ?? '{}', true);
    }

    public function isRunning(int $now): bool {
        return $this->getEnded() === null && $this->getUpdated() > $now - self::SILENT_AFTER_SECONDS;
    }
}
