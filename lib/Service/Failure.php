<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

/**
 * An exception as a line for the log. Never give Nextcloud the exception itself: it writes down the arguments of all
 * functions, also those of its own that store something, and with them what was said, names, own words or a key.
 */
final class Failure {
    public static function describe(\Throwable $e): string {
        // Nextcloud wraps errors of PHP for a middleware
        $e = get_class($e) === \Exception::class ? $e->getPrevious() ?? $e : $e;
        return sprintf('%s: %s (%s:%d)', get_class($e), self::reason($e), basename($e->getFile()), $e->getLine());
    }

    /** Databases repeat values in their messages: "Failing row contains (…)" */
    private static function reason(\Throwable $e): string {
        $isDatabase = false;
        for ($cause = $e; $cause !== null; $cause = $cause->getPrevious()) {
            if (preg_match('/SQLSTATE\[\w+\]/', $cause->getMessage(), $state)) {
                return $state[0];
            }
            $isDatabase = $isDatabase || preg_match('/^(?:OCP?\\\\DB|Doctrine|PDOException)/', get_class($cause));
        }
        return $isDatabase ? 'code ' . $e->getCode() : $e->getMessage();
    }
}
