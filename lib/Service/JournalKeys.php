<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCA\Scribe\Db\JournalKeyMapper;
use OCP\Security\ICrypto;

/**
 * As long as a recording is not stored on the server, the browser keeps it in its own files, encrypted.
 * Each recording has a key of its own, and that one lies beside it, locked with the public key of the user.
 * Only this class can open it, for whoever is signed in. The private key never leaves the server.
 *
 * A pair is never deleted, except with the account: whatever still waits in a browser could not be read any more. If the server
 * cannot open the one it has, because its secret has changed or one machine of several has another one, a second pair comes
 * beside it. With the right secret the first one works again. So a user may have several, and "owner" tells that they belong to
 * the same person: a random number that stays for ever.
 */
class JournalKeys {
    private const BITS = 3072;
    /** What the browser calls AES-256 */
    private const KEY_LENGTH = 32;

    public function __construct(private JournalKeyMapper $mapper, private ICrypto $crypto) {}

    /** @return array{key: string, owner: string} key: the public one as browsers read it (SPKI, base64) */
    public function forBrowser(string $userId): array {
        // Twice: another page may have made one in the same moment
        for ($try = 0; $try < 2; $try++) {
            $pairs = $this->mapper->findAll($userId);
            foreach ($pairs as $pair) {
                if ($this->unlock($pair['private']) !== null) {
                    return ['key' => $pair['public'], 'owner' => $pair['owner']];
                }
            }
            $owner = $pairs[0]['owner'] ?? bin2hex(random_bytes(16));
            $new = $this->create();
            if ($this->mapper->add($userId, ($pairs[0]['number'] ?? 0) + 1, $owner, $new['public'], $new['private'])) {
                return ['key' => $new['public'], 'owner' => $owner];
            }
        }
        throw new \RuntimeException('No key for unsent recordings');
    }

    /**
     * @param string $locked the key of one recording, locked by the browser (RSA-OAEP, base64)
     * @return ?string the key (base64), null if it does not belong to this user, or cannot be opened now
     */
    public function open(string $userId, string $locked): ?string {
        $bytes = base64_decode($locked, true);
        if ($bytes === false || strlen($bytes) !== intdiv(self::BITS, 8)) {
            return null;
        }
        foreach ($this->mapper->findAll($userId) as $pair) {
            $private = $this->unlock($pair['private']);
            if ($private === null) {
                continue;
            }
            $isOpen = openssl_private_decrypt($bytes, $key, $private, OPENSSL_PKCS1_OAEP_PADDING);
            // Otherwise the next one who asks OpenSSL gets our error
            while (openssl_error_string() !== false);
            if ($isOpen && strlen($key) === self::KEY_LENGTH) {
                return base64_encode($key);
            }
        }
        return null;
    }

    public function deleteAllOf(string $userId): void {
        $this->mapper->deleteAllOf($userId);
    }

    /** @return array{public: string, private: string} the private one locked with the secret of this Nextcloud */
    private function create(): array {
        $pair = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_RSA, 'private_key_bits' => self::BITS]);
        if ($pair === false || !openssl_pkey_export($pair, $private)) {
            throw new \RuntimeException('OpenSSL could not make a key: ' . openssl_error_string());
        }
        $public = preg_replace('/-----[^-]+-----|\s/', '', openssl_pkey_get_details($pair)['key']);
        return ['public' => $public, 'private' => $this->crypto->encrypt($private)];
    }

    private function unlock(#[\SensitiveParameter] string $private): ?string {
        try {
            return $this->crypto->decrypt($private);
        } catch (\Exception) {
            return null;
        }
    }
}
