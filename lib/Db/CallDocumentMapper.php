<?php
declare(strict_types=1);
namespace OCA\Scribe\Db;

use OCP\AppFramework\Db\QBMapper;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IDBConnection;

/** @extends QBMapper<CallDocument> */
class CallDocumentMapper extends QBMapper {
    public function __construct(IDBConnection $db) {
        parent::__construct($db, 'scribe_call_documents', CallDocument::class);
    }

    public function findTranscript(string $token, string $userId, int $fileId): ?CallDocument {
        $query = $this->selectTranscript($userId, $fileId);
        $query->andWhere($query->expr()->eq('token', $query->createNamedParameter($token)));
        return $this->findEntities($query)[0] ?? null;
    }

    /** In whatever conversation */
    public function findOwnTranscript(string $userId, int $fileId): ?CallDocument {
        return $this->findEntities($this->selectTranscript($userId, $fileId))[0] ?? null;
    }

    /** @return list<int> their file IDs, the latest call first */
    public function findOwnTranscripts(string $userId, int $limit): array {
        $query = $this->db->getQueryBuilder();
        $query->select('file_id')
            ->from($this->getTableName())
            ->where($query->expr()->eq('user_id', $query->createNamedParameter($userId)))
            ->andWhere($query->expr()->eq('file_id', 'transcript_id'))
            ->orderBy('started', 'DESC')
            ->setMaxResults($limit);
        $result = $query->executeQuery();
        $ids = array_map(intval(...), array_column($result->fetchAll(), 'file_id'));
        $result->closeCursor();
        return $ids;
    }

    /** @return list<int> the IDs of the transcripts, the latest call first */
    public function findCalls(string $token, int $limit, int $offset): array {
        $query = $this->db->getQueryBuilder();
        $query->select('transcript_id')
            ->selectAlias($query->func()->max('started'), 'latest')
            ->from($this->getTableName())
            ->where($query->expr()->eq('token', $query->createNamedParameter($token)))
            ->groupBy('transcript_id')
            ->orderBy('latest', 'DESC')
            ->addOrderBy('transcript_id', 'DESC')
            ->setMaxResults($limit)
            ->setFirstResult($offset);
        $result = $query->executeQuery();
        $ids = array_map(intval(...), array_column($result->fetchAll(), 'transcript_id'));
        $result->closeCursor();
        return $ids;
    }

    /**
     * @param list<int> $transcriptIds
     * @return list<CallDocument> as they were made, so the transcript comes before the minutes
     */
    public function findByCalls(string $token, array $transcriptIds): array {
        $query = $this->select();
        $query->where($query->expr()->eq('token', $query->createNamedParameter($token)))
            ->andWhere($query->expr()->in('transcript_id', $query->createNamedParameter($transcriptIds, IQueryBuilder::PARAM_INT_ARRAY)))
            ->orderBy('id');
        return $this->findEntities($query);
    }

    /**
     * Forget those of these files that do not exist any more. Nextcloud also reports a
     * file as removed when it only moves to another storage, where it keeps its ID.
     *
     * @param list<int> $fileIds
     */
    public function deleteGone(array $fileIds): void {
        foreach (array_chunk($fileIds, 1000) as $chunk) {
            // This is asked for every file somebody deletes, and nearly none of them is ours
            $ours = $this->findIds($this->getTableName(), 'file_id', $chunk);
            $gone = $ours === [] ? [] : array_diff($ours, $this->findIds('filecache', 'fileid', $ours));
            if ($gone !== []) {
                $this->deleteWhere('file_id', array_values($gone));
            }
        }
    }

    public function deleteByToken(string $token): void {
        $this->deleteWhere('token', [$token]);
    }

    public function deleteByUser(string $userId): void {
        $this->deleteWhere('user_id', [$userId]);
    }

    /**
     * @param list<int> $ids
     * @return list<int>
     */
    private function findIds(string $table, string $column, array $ids): array {
        $query = $this->db->getQueryBuilder();
        $query->select($column)
            ->from($table)
            ->where($query->expr()->in($column, $query->createNamedParameter($ids, IQueryBuilder::PARAM_INT_ARRAY)))
            ->runAcrossAllShards();
        $result = $query->executeQuery();
        $found = array_map(intval(...), array_column($result->fetchAll(), $column));
        $result->closeCursor();
        return $found;
    }

    /** @param list<int>|list<string> $values */
    private function deleteWhere(string $column, array $values): void {
        $type = is_int($values[0]) ? IQueryBuilder::PARAM_INT_ARRAY : IQueryBuilder::PARAM_STR_ARRAY;
        $query = $this->db->getQueryBuilder();
        $query->delete($this->getTableName())
            ->where($query->expr()->in($column, $query->createNamedParameter($values, $type)))
            ->executeStatement();
    }

    private function selectTranscript(string $userId, int $fileId): IQueryBuilder {
        $query = $this->select();
        $id = $query->createNamedParameter($fileId, IQueryBuilder::PARAM_INT);
        return $query->where($query->expr()->eq('file_id', $id))
            ->andWhere($query->expr()->eq('transcript_id', $id))
            ->andWhere($query->expr()->eq('user_id', $query->createNamedParameter($userId)));
    }

    private function select(): IQueryBuilder {
        $query = $this->db->getQueryBuilder();
        return $query->select('*')->from($this->getTableName());
    }
}
