<?php
// Run with: php tests/php/journalKeys.php    The keys of recordings that wait in a browser: who can open them, and who cannot
declare(strict_types=1);
namespace OCP\Security { interface ICrypto { public function encrypt(string $text, string $password = ''): string; public function decrypt(string $text, string $password = ''): string; } }
namespace OCA\Scribe\Db {
    /** The table */
    class JournalKeyMapper {
        public array $rows = []; public ?\Closure $before = null;
        public function findAll(string $user): array { return array_reverse(array_values($this->rows[$user] ?? [])); }
        public function add(string $user, int $number, string $owner, string $public, string $private): bool { if ($this->before) { [$before, $this->before] = [$this->before, null]; $before(); } if (isset($this->rows[$user][$number])) return false; $this->rows[$user][$number] = ['number' => $number, 'owner' => $owner, 'public' => $public, 'private' => $private]; return true; }
        public function deleteAllOf(string $user): void { unset($this->rows[$user]); }
    }
}
namespace {
    use OCA\Scribe\Db\JournalKeyMapper;
    use OCA\Scribe\Service\JournalKeys;
    require __DIR__ . '/../../lib/Service/JournalKeys.php';
    $failed = 0;
    $check = function (string $what, $expected, $actual) use (&$failed) {
        $ok = $expected === $actual;
        echo $ok ? 'ok   ' : 'FAIL ', $what, $ok ? '' : ': ' . json_encode($actual), "\n";
        $failed += $ok ? 0 : 1;
    };
    $crypto = new class implements OCP\Security\ICrypto {
        public string $secret = 'one';
        public function encrypt(string $text, string $password = ''): string { return $this->secret . '|' . base64_encode($text); }
        public function decrypt(string $text, string $password = ''): string { [$secret, $rest] = explode('|', $text); return $secret === $this->secret ? base64_decode($rest) : throw new \Exception('HMAC does not match.'); }
    };
    $table = new JournalKeyMapper();
    $keys = new JournalKeys($table, $crypto);
    /** What the browser does */
    $lock = function (string $public, string $key): string { openssl_public_encrypt($key, $locked, "-----BEGIN PUBLIC KEY-----\n" . chunk_split($public, 64) . '-----END PUBLIC KEY-----', OPENSSL_PKCS1_OAEP_PADDING); return base64_encode($locked); };
    $own = random_bytes(32);

    $anna = $keys->forBrowser('anna')['key'];
    $locked = $lock($anna, $own);
    $check('Anna gets the key of her recording back', base64_encode($own), $keys->open('anna', $locked));
    $check('the pair stays the same', $anna, $keys->forBrowser('anna')['key']);
    $check('the private key never stands in the table as it is', [false, false], [str_contains($table->rows['anna'][1]['private'], 'PRIVATE'), str_contains($anna, 'BEGIN')]);
    $ben = $keys->forBrowser('ben')['key'];
    $check('Ben has another one and opens nothing of hers', [true, null], [$ben !== $anna, $keys->open('ben', $locked)]);
    $check('whoever has no pair opens nothing, and gets none by asking', [null, false], [$keys->open('eva', $locked), isset($table->rows['eva'])]);
    $check('nonsense, nothing, something cut off or much too long', [null, null, null, null], array_map(fn ($text) => $keys->open('anna', $text), ['%%%', '', substr($locked, 0, 100), str_repeat('A', 1_000_000)]));
    $check('only keys are opened: nothing else that somebody has locked with it', null, $keys->open('anna', $lock($anna, 'a word')));
    $check('OpenSSL keeps no error for the next one', false, openssl_error_string());

    // Two pages at the same moment
    $table->before = function () use ($table, $crypto, &$first) { $first = (new JournalKeys($table, $crypto))->forBrowser('carl')['key']; };
    $check('of two pages at once, both get the same pair', true, $keys->forBrowser('carl')['key'] === $first);

    // One machine of several has another secret, or somebody has restored the wrong config.php
    $before = $keys->forBrowser('anna');
    $crypto->secret = 'two';
    $check('with another secret of Nextcloud the old one cannot be opened', null, $keys->open('anna', $locked));
    $new = $keys->forBrowser('anna');
    $check('… and new recordings get a new pair, of the same owner', [true, $before['owner'], base64_encode($own)], [$new['key'] !== $before['key'], $new['owner'], $keys->open('anna', $lock($new['key'], $own))]);
    $check('… always the same one, however often she comes', [$new, 2], [$keys->forBrowser('anna'), count($table->rows['anna'])]);
    $crypto->secret = 'one';
    $check('the right secret is back: nothing was lost', [$before, base64_encode($own)], [$keys->forBrowser('anna'), $keys->open('anna', $locked)]);
    $check('both machines go on with their own, and no third one comes', 2, (function () use ($crypto, $keys, $table) { foreach (['two', 'one', 'two', 'one'] as $crypto->secret) $keys->forBrowser('anna'); return count($table->rows['anna']); })());
    $check('the owner tells nothing about the user, and is another one for everybody', [1, false], [preg_match('/^[0-9a-f]{32}$/', $before['owner']), $before['owner'] === $keys->forBrowser('ben')['owner']]);
    $keys->deleteAllOf('anna');
    $check('all of it goes with the account', [[], true], [$table->findAll('anna'), isset($table->rows['carl'])]);
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
