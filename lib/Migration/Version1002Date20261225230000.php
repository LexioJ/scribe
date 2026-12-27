<?php
declare(strict_types=1);
namespace OCA\Scribe\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** Which transcripts and minutes belong to which call. No content. */
class Version1002Date20261225230000 extends SimpleMigrationStep {
    public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
        /** @var ISchemaWrapper $schema */
        $schema = $schemaClosure();
        if ($schema->hasTable('scribe_call_documents')) {
            return null;
        }
        $table = $schema->createTable('scribe_call_documents');
        $table->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
        $table->addColumn('token', Types::STRING, ['notnull' => true, 'length' => 32]);
        $table->addColumn('user_id', Types::STRING, ['notnull' => true, 'length' => 64]);
        $table->addColumn('file_id', Types::BIGINT, ['notnull' => true]);
        $table->addColumn('transcript_id', Types::BIGINT, ['notnull' => true]);
        $table->addColumn('started', Types::BIGINT, ['notnull' => true]);
        $table->addColumn('ended', Types::BIGINT, ['notnull' => true]);
        $table->setPrimaryKey(['id']);
        $table->addUniqueIndex(['file_id', 'token'], 'scribe_docs_file');
        $table->addIndex(['token', 'started'], 'scribe_docs_started');
        return $schema;
    }
}
