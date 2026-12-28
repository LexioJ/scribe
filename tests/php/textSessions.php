<?php

declare(strict_types=1);

// A document has the ID of its file (up to 9.0.2) or one of its own (since 9.0.3)
namespace Psr\Container { interface ContainerInterface { public function get(string $id); } }
namespace Psr\Log { interface LoggerInterface { public function warning($message, array $context = []); } }

namespace {
    use OCA\Scribe\Service\TextSessions;

    if (!isset($argv[1])) {
        $failed = 0;
        foreach (['int', 'own', 'string', 'none', 'other'] as $kind) {
            passthru(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__FILE__) . " $kind", $code);
            $failed += $code;
        }
        echo $failed ? "$failed failed\n" : "all good\n";
        exit($failed ? 1 : 0);
    }

    $kind = $argv[1];
    $body = $kind === 'other' ? 'throw new RuntimeException();' : 'return $id == ' . ($kind === 'own' ? '900' : '7') . ' ? [["userId" => "anna"]] : [];';
    if ($kind !== 'none') {
        eval('declare(strict_types=1); namespace OCA\Text\Service; class SessionService { public function getActiveSessions(' . (['other' => 'int', 'own' => 'string'][$kind] ?? $kind) . ' $id): array { ' . str_replace('new Run', 'new \Run', $body) . ' } }');
    }
    if ($kind === 'own') {
        // File 7 is document 900, and nobody has ever opened file 8
        eval('declare(strict_types=1); namespace OCA\Text\Service; class DocumentService { public function getDocumentForFile(int $id): ?object { return $id === 7 ? new class { public function getId(): string { return "900"; } } : null; } }');
    }
    require __DIR__ . '/../../lib/Service/Failure.php';
    require __DIR__ . '/../../lib/Service/TextSessions.php';
    $container = new class implements Psr\Container\ContainerInterface { public function get(string $id) { return new $id(); } };
    $logger = new class implements Psr\Log\LoggerInterface { public function warning($message, array $context = []) {} };
    $sessions = new TextSessions($container, $logger);
    $found = [$sessions->isOpen(7), $sessions->isOpen(7, 'anna'), $sessions->isOpen(7, 'ben'), $sessions->isOpen(8)];
    // Without Text nothing is open; if it does not answer or nobody knows its IDs, everything counts as open
    $expected = match ($kind) { 'none' => [false, false, false, false], 'other', 'string' => [true, true, true, true], default => [true, false, true, false] };
    echo $found === $expected ? 'ok   ' : 'FAIL ', $kind, "\n";
    exit($found === $expected ? 0 : 1);
}
