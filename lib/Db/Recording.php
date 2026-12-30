<?php
declare(strict_types=1);
namespace OCA\Scribe\Db;

use OCP\AppFramework\Db\Entity;
use OCP\DB\Types;

/**
 * Sound kept for a short time to write a more accurate transcript.
 *
 * recording → waiting → running → ready → applying → (deleted)
 *                 ↖ retry ↙  ↘ failed
 *
 * @method string getUserId()
 * @method void setUserId(string $userId)
 * @method int|null getFileId()
 * @method void setFileId(int $fileId)
 * @method string getStatus()
 * @method void setStatus(string $status)
 * @method int getAttempts()
 * @method void setAttempts(int $attempts)
 * @method int getCreated()
 * @method void setCreated(int $created)
 * @method int getUpdated()
 * @method void setUpdated(int $updated)
 * @method string|null getDetails()
 * @method void setDetails(string $details)
 */
class Recording extends Entity {
    /** The browser is still sending sound */
    public const RECORDING = 'recording';
    public const WAITING = 'waiting';
    public const RUNNING = 'running';
    /** The new text exists, but the transcript is still open somewhere */
    public const READY = 'ready';
    /** Somebody is putting it into the transcript right now */
    public const APPLYING = 'applying';
    public const FAILED = 'failed';

    protected string $userId = '';
    protected ?int $fileId = null;
    protected string $status = '';
    protected int $attempts = 0;
    protected int $created = 0;
    protected int $updated = 0;
    protected ?string $details = null;

    public function __construct() {
        $this->addType('fileId', Types::BIGINT);
        $this->addType('attempts', Types::INTEGER);
        $this->addType('created', Types::BIGINT);
        $this->addType('updated', Types::BIGINT);
    }

    /** @return array{turns: list<array{from: float, name: string}>, live: list<array{start: float, end: float, text: string}>, hasHeadings: bool, isEdited: bool, language: string, bodyHash: string} */
    public function readDetails(): array {
        return json_decode((string)$this->getDetails(), true, 8, JSON_THROW_ON_ERROR);
    }
}
