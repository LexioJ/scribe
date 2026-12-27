<?php
declare(strict_types=1);
namespace OCA\Scribe\Db;

use OCP\AppFramework\Db\Entity;
use OCP\DB\Types;

/**
 * A document that belongs to a call: the transcript, or minutes made from it.
 *
 * @method string getToken()
 * @method void setToken(string $token)
 * @method string getUserId()
 * @method void setUserId(string $userId)
 * @method int getFileId()
 * @method void setFileId(int $fileId)
 * @method int getTranscriptId()
 * @method void setTranscriptId(int $transcriptId)
 * @method int getStarted()
 * @method void setStarted(int $started)
 * @method int getEnded()
 * @method void setEnded(int $ended)
 */
class CallDocument extends Entity {
    protected string $token = '';
    protected string $userId = '';
    protected int $fileId = 0;
    /** Stands for the call, also after the transcript was deleted */
    protected int $transcriptId = 0;
    /** Of the transcript, not of this document */
    protected int $started = 0;
    protected int $ended = 0;

    public function __construct() {
        $this->addType('fileId', Types::BIGINT);
        $this->addType('transcriptId', Types::BIGINT);
        $this->addType('started', Types::BIGINT);
        $this->addType('ended', Types::BIGINT);
    }

    public function isTranscript(): bool {
        return $this->getFileId() === $this->getTranscriptId();
    }
}
