<?php
declare(strict_types=1);
namespace OCA\Scribe\Db;

use OCP\AppFramework\Db\Entity;
use OCP\DB\Types;

/**
 * A sound recording that belongs to a transcript. A dictation that went on has several.
 *
 * @method string getUserId()
 * @method void setUserId(string $userId)
 * @method int getTextId()
 * @method void setTextId(int $textId)
 * @method int getSoundId()
 * @method void setSoundId(int $soundId)
 * @method int getKind()
 * @method void setKind(int $kind)
 */
class Sound extends Entity {
    /** Only this one gets the title of the transcript, and may be deleted together with it */
    public const RECORDED = 0;
    /** Made elsewhere, so it is a file of the user's own */
    public const IMPORTED = 1;
    /** From before Scribe 1.5, by name and time. It may be the only sound of another recording, so it is only there to listen to. */
    public const GUESSED = 2;

    /** Whoever made the transcript */
    protected string $userId = '';
    protected int $textId = 0;
    protected int $soundId = 0;
    protected int $kind = self::RECORDED;

    public function __construct() {
        $this->addType('textId', Types::BIGINT);
        $this->addType('soundId', Types::BIGINT);
        $this->addType('kind', Types::SMALLINT);
    }
}
