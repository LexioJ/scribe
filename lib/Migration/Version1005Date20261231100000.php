<?php
declare(strict_types=1);
namespace OCA\Scribe\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** Which sound recordings belong to a transcript */
class Version1005Date20261231100000 extends SimpleMigrationStep {
    public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
        /** @var ISchemaWrapper $schema */
        $schema = $schemaClosure();
        if ($schema->hasTable('scribe_sounds')) {
            return null;
        }
        $table = $schema->createTable('scribe_sounds');
        $table->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
        $table->addColumn('user_id', Types::STRING, ['notnull' => true, 'length' => 64]);
        $table->addColumn('text_id', Types::BIGINT, ['notnull' => true]);
        $table->addColumn('sound_id', Types::BIGINT, ['notnull' => true]);
        // See Sound: recorded by Scribe, imported, or guessed
        $table->addColumn('kind', Types::SMALLINT, ['notnull' => true, 'default' => 0]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['text_id', 'sound_id'], 'scribe_sounds_pair');
        $table->addIndex(['sound_id'], 'scribe_sounds_sound');
        $table->addIndex(['user_id'], 'scribe_sounds_user');
        return $schema;
    }
}
