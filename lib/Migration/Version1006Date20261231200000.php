<?php
declare(strict_types=1);
namespace OCA\Scribe\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** Pairs of keys, mostly one for each user, for recordings that still wait in a browser. See JournalKeys */
class Version1006Date20261231200000 extends SimpleMigrationStep {
    public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
        /** @var ISchemaWrapper $schema */
        $schema = $schemaClosure();
        if ($schema->hasTable('scribe_journal_keys')) {
            return null;
        }
        $table = $schema->createTable('scribe_journal_keys');
        $table->addColumn('user_id', Types::STRING, ['notnull' => true, 'length' => 64]);
        // The first pair is 1. Another one only comes if the server cannot open any of those before, see JournalKeys
        $table->addColumn('number', Types::INTEGER, ['notnull' => true]);
        $table->addColumn('owner', Types::STRING, ['notnull' => true, 'length' => 32]);
        $table->addColumn('public_key', Types::TEXT, ['notnull' => true]);
        $table->addColumn('private_key', Types::TEXT, ['notnull' => true]);
        // Two pages opened at the same moment must not end up with two pairs
        $table->setPrimaryKey(['user_id', 'number']);
        return $schema;
    }
}
