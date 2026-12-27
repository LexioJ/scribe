<?php
declare(strict_types=1);
namespace OCA\Scribe\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** Recordings waiting for a more accurate transcript */
class Version1001Date20261224120000 extends SimpleMigrationStep {
    public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
        /** @var ISchemaWrapper $schema */
        $schema = $schemaClosure();
        if ($schema->hasTable('scribe_recordings')) {
            return null;
        }
        $table = $schema->createTable('scribe_recordings');
        $table->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
        $table->addColumn('user_id', Types::STRING, ['notnull' => true, 'length' => 64]);
        $table->addColumn('file_id', Types::BIGINT, ['notnull' => false]);
        $table->addColumn('status', Types::STRING, ['notnull' => true, 'length' => 16]);
        $table->addColumn('attempts', Types::INTEGER, ['notnull' => true, 'default' => 0]);
        $table->addColumn('created', Types::BIGINT, ['notnull' => true]);
        $table->addColumn('updated', Types::BIGINT, ['notnull' => true]);
        $table->addColumn('details', Types::TEXT, ['notnull' => false]);
        $table->setPrimaryKey(['id']);
        $table->addIndex(['user_id', 'file_id'], 'scribe_rec_user_file');
        $table->addIndex(['status'], 'scribe_rec_status');
        return $schema;
    }
}
