<?php
declare(strict_types=1);
namespace OCA\Scribe\Db;

use OCP\AppFramework\Db\DoesNotExistException;
use OCP\AppFramework\Db\QBMapper;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IDBConnection;

/** @extends QBMapper<CallNotes> */
class CallNotesMapper extends QBMapper {
    public function __construct(IDBConnection $db) {
        parent::__construct($db, 'scribe_call_notes', CallNotes::class);
    }

    /** @throws DoesNotExistException */
    public function find(int $id): CallNotes {
        $query = $this->select();
        $query->where($query->expr()->eq('id', $query->createNamedParameter($id, IQueryBuilder::PARAM_INT)));
        return $this->findEntity($query);
    }

    /** @return list<CallNotes> the latest one first */
    public function findByToken(string $token): array {
        $query = $this->select();
        $query->where($query->expr()->eq('token', $query->createNamedParameter($token)))->orderBy('created', 'DESC');
        return $this->findEntities($query);
    }

    /** @return list<CallNotes> */
    public function findByUser(string $userId): array {
        $query = $this->select();
        $query->where($query->expr()->eq('user_id', $query->createNamedParameter($userId)));
        return $this->findEntities($query);
    }

    public function deleteCreatedBefore(int $time): void {
        $query = $this->db->getQueryBuilder();
        $query->delete($this->getTableName())
            ->where($query->expr()->lt('created', $query->createNamedParameter($time, IQueryBuilder::PARAM_INT)))
            ->executeStatement();
    }

    /**
     * Several people work on it at the same time: a change only counts if nobody was
     * faster, and if it is still open for the same people.
     *
     * @param 'state'|'helpers' $column
     */
    public function swap(CallNotes $notes, string $column, ?string $value): bool {
        $version = $notes->getVersion() + 1;
        $query = $this->db->getQueryBuilder();
        $query->update($this->getTableName())
            ->set($column, $query->createNamedParameter($value))
            ->set('version', $query->createNamedParameter($version, IQueryBuilder::PARAM_INT))
            ->where($query->expr()->eq('id', $query->createNamedParameter($notes->getId(), IQueryBuilder::PARAM_INT)))
            ->andWhere($query->expr()->eq('version', $query->createNamedParameter($version - 1, IQueryBuilder::PARAM_INT)))
            ->andWhere($query->expr()->eq('audience', $query->createNamedParameter($notes->getAudience())));
        return $query->executeStatement() === 1;
    }

    private function select(): IQueryBuilder {
        $query = $this->db->getQueryBuilder();
        return $query->select('*')->from($this->getTableName());
    }
}
