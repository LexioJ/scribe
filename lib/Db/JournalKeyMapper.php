<?php
declare(strict_types=1);
namespace OCA\Scribe\Db;

use OCP\DB\Exception;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IDBConnection;

class JournalKeyMapper {
    private const TABLE = 'scribe_journal_keys';

    public function __construct(private IDBConnection $db) {}

    /** @return list<array{number: int, owner: string, public: string, private: string}> the newest first */
    public function findAll(string $userId): array {
        $query = $this->db->getQueryBuilder();
        $result = $query->select('number', 'owner', 'public_key', 'private_key')
            ->from(self::TABLE)
            ->where($query->expr()->eq('user_id', $query->createNamedParameter($userId)))
            ->orderBy('number', 'DESC')
            ->executeQuery();
        $rows = $result->fetchAll();
        $result->closeCursor();
        return array_map(fn (array $row): array => ['number' => (int)$row['number'], 'owner' => $row['owner'], 'public' => $row['public_key'], 'private' => $row['private_key']], $rows);
    }

    /** @return bool false if somebody was faster */
    public function add(string $userId, int $number, string $owner, string $public, #[\SensitiveParameter] string $private): bool {
        $query = $this->db->getQueryBuilder();
        try {
            $query->insert(self::TABLE)
                ->values([
                    'user_id' => $query->createNamedParameter($userId),
                    'number' => $query->createNamedParameter($number, IQueryBuilder::PARAM_INT),
                    'owner' => $query->createNamedParameter($owner),
                    'public_key' => $query->createNamedParameter($public),
                    'private_key' => $query->createNamedParameter($private),
                ])
                ->executeStatement();
            return true;
        } catch (Exception $e) {
            if ($e->getReason() === Exception::REASON_UNIQUE_CONSTRAINT_VIOLATION) {
                return false;
            }
            throw $e;
        }
    }

    public function deleteAllOf(string $userId): void {
        $query = $this->db->getQueryBuilder();
        $query->delete(self::TABLE)
            ->where($query->expr()->eq('user_id', $query->createNamedParameter($userId)))
            ->executeStatement();
    }
}
