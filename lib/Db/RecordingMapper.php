<?php
declare(strict_types=1);
namespace OCA\Scribe\Db;

use OCP\AppFramework\Db\DoesNotExistException;
use OCP\AppFramework\Db\QBMapper;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IDBConnection;

/** @extends QBMapper<Recording> */
class RecordingMapper extends QBMapper {
    public function __construct(IDBConnection $db) {
        parent::__construct($db, 'scribe_recordings', Recording::class);
    }

    /**
     * @param string|null $userId Only if it belongs to this user
     * @throws DoesNotExistException
     */
    public function find(int $id, ?string $userId = null): Recording {
        $query = $this->select();
        $query->where($query->expr()->eq('id', $query->createNamedParameter($id, IQueryBuilder::PARAM_INT)));
        if ($userId !== null) {
            $query->andWhere($query->expr()->eq('user_id', $query->createNamedParameter($userId)));
        }
        return $this->findEntity($query);
    }

    /** The latest recording for a transcript */
    public function findByFile(int $fileId, string $userId): ?Recording {
        $query = $this->select();
        $query->where($query->expr()->eq('user_id', $query->createNamedParameter($userId)))
            ->andWhere($query->expr()->eq('file_id', $query->createNamedParameter($fileId, IQueryBuilder::PARAM_INT)))
            ->orderBy('id', 'DESC')
            ->setMaxResults(1);
        return $this->findEntities($query)[0] ?? null;
    }

    /** @return list<Recording> */
    public function findByUser(string $userId): array {
        $query = $this->select();
        $query->where($query->expr()->eq('user_id', $query->createNamedParameter($userId)));
        return $this->findEntities($query);
    }

    /** @return list<Recording> */
    public function findByStatus(string $status): array {
        $query = $this->select();
        $query->where($query->expr()->eq('status', $query->createNamedParameter($status)));
        return $this->findEntities($query);
    }

    /** @return list<Recording> */
    public function findCreatedBefore(int $time): array {
        $query = $this->select();
        $query->where($query->expr()->lt('created', $query->createNamedParameter($time, IQueryBuilder::PARAM_INT)));
        return $this->findEntities($query);
    }

    /** Change the status only if nobody else did in the meantime */
    public function claim(Recording $recording, string $from, string $to, int $now): bool {
        $query = $this->db->getQueryBuilder();
        $query->update($this->getTableName())
            ->set('status', $query->createNamedParameter($to))
            ->set('updated', $query->createNamedParameter($now, IQueryBuilder::PARAM_INT))
            ->where($query->expr()->eq('id', $query->createNamedParameter($recording->getId(), IQueryBuilder::PARAM_INT)))
            ->andWhere($query->expr()->eq('status', $query->createNamedParameter($from)));
        if ($query->executeStatement() !== 1) {
            return false;
        }
        $recording->setStatus($to);
        $recording->setUpdated($now);
        return true;
    }

    private function select(): IQueryBuilder {
        $query = $this->db->getQueryBuilder();
        return $query->select('*')->from($this->getTableName());
    }
}
