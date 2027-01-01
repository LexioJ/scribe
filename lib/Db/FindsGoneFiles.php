<?php
declare(strict_types=1);
namespace OCA\Scribe\Db;

use OCP\DB\QueryBuilder\IQueryBuilder;

/** For tables with IDs of files */
trait FindsGoneFiles {
    /**
     * Those of these files that stand in our table and do not exist any more. Nextcloud also reports a
     * file as removed when it only moves to another storage, where it keeps its ID.
     *
     * @param list<int> $fileIds
     * @return list<int>
     */
    private function findGone(string $column, array $fileIds): array {
        // This is asked for every file somebody deletes, and nearly none of them is ours
        $ours = $this->findIds($this->getTableName(), $column, $fileIds);
        return $ours === [] ? [] : array_values(array_diff($ours, $this->findIds('filecache', 'fileid', $ours)));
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
}
