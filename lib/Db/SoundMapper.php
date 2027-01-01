<?php
declare(strict_types=1);
namespace OCA\Scribe\Db;

use OCP\AppFramework\Db\QBMapper;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IDBConnection;

/** @extends QBMapper<Sound> */
class SoundMapper extends QBMapper {
    use FindsGoneFiles;

    public function __construct(IDBConnection $db) {
        parent::__construct($db, 'scribe_sounds', Sound::class);
    }

    /** @return list<Sound> as they were recorded */
    public function findByText(int $textId): array {
        return $this->findBy('text_id', $textId);
    }

    /** @return list<Sound> */
    public function findBySound(int $soundId): array {
        return $this->findBy('sound_id', $soundId);
    }

    /** @param list<int> $fileIds texts or sounds; those that still exist somewhere are kept */
    public function deleteGone(array $fileIds): void {
        foreach (array_chunk($fileIds, 1000) as $chunk) {
            foreach (['text_id', 'sound_id'] as $column) {
                $gone = $this->findGone($column, $chunk);
                if ($gone !== []) {
                    $query = $this->db->getQueryBuilder();
                    $query->delete($this->getTableName())
                        ->where($query->expr()->in($column, $query->createNamedParameter($gone, IQueryBuilder::PARAM_INT_ARRAY)))
                        ->executeStatement();
                }
            }
        }
    }

    public function deleteByUser(string $userId): void {
        $query = $this->db->getQueryBuilder();
        $query->delete($this->getTableName())
            ->where($query->expr()->eq('user_id', $query->createNamedParameter($userId)))
            ->executeStatement();
    }

    /** @return list<Sound> */
    private function findBy(string $column, int $id): array {
        $query = $this->db->getQueryBuilder();
        $query->select('*')
            ->from($this->getTableName())
            ->where($query->expr()->eq($column, $query->createNamedParameter($id, IQueryBuilder::PARAM_INT)))
            ->orderBy('id');
        return $this->findEntities($query);
    }
}
