<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCP\Files\File;
use OCP\Files\Storage\ISharedStorage;

final class Shares {
    /** Someone may share a file for viewing, or even for editing, but without the permission to download it */
    public static function mayDownload(File $file): bool {
        $storage = $file->getStorage();
        if (!$storage->instanceOfStorage(ISharedStorage::class)) {
            return true;
        }
        /** @var ISharedStorage $storage */
        return $storage->getShare()->getAttributes()?->getAttribute('permissions', 'download') !== false;
    }
}
