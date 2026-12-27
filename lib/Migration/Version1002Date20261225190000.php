<?php
declare(strict_types=1);
namespace OCA\Scribe\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** Transcripts of calls, and what several people know about their notes */
class Version1002Date20261225190000 extends SimpleMigrationStep {
    public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
        /** @var ISchemaWrapper $schema */
        $schema = $schemaClosure();
        if ($schema->hasTable('scribe_call_notes')) {
            return null;
        }
        $table = $schema->createTable('scribe_call_notes');
        $table->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
        $table->addColumn('token', Types::STRING, ['notnull' => true, 'length' => 32]);
        $table->addColumn('user_id', Types::STRING, ['notnull' => true, 'length' => 64]);
        $table->addColumn('file_id', Types::BIGINT, ['notnull' => true]);
        $table->addColumn('audience', Types::STRING, ['notnull' => true, 'length' => 16]);
        $table->addColumn('version', Types::INTEGER, ['notnull' => true, 'default' => 1]);
        $table->addColumn('state', Types::TEXT, ['notnull' => false, 'length' => 16777215]);
        $table->addColumn('helpers', Types::TEXT, ['notnull' => false]);
        $table->addColumn('started', Types::BIGINT, ['notnull' => true]);
        $table->addColumn('updated', Types::BIGINT, ['notnull' => true]);
        $table->addColumn('ended', Types::BIGINT, ['notnull' => false]);
        $table->addColumn('created', Types::BIGINT, ['notnull' => true]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['token', 'user_id', 'file_id'], 'scribe_notes_transcript');
        $table->addIndex(['created'], 'scribe_notes_created');
        return $schema;
    }
}
