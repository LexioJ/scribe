<?php

declare(strict_types=1);

// Text wants the ID of a file as a number (up to 9.0.2) or as a string (since 9.0.3)
namespace Psr\Container { interface ContainerInterface { public function get(string $id); } }
namespace Psr\Log { interface LoggerInterface { public function warning($message, array $context = []); } }

namespace {
    use OCA\Scribe\Service\TextSessions;

    if (!isset($argv[1])) {
        $failed = 0;
        foreach (['int', 'string', 'none', 'other'] as $kind) {
            passthru(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__FILE__) . " $kind", $code);
            $failed += $code;
        }
        echo $failed ? "$failed failed\n" : "all good\n";
        exit($failed ? 1 : 0);
    }

    $kind = $argv[1];
    $body = $kind === 'other' ? 'throw new RuntimeException();' : 'return $id == 7 ? [["userId" => "anna"]] : [];';
    if ($kind !== 'none') {
        eval('declare(strict_types=1); namespace OCA\Text\Service; class SessionService { public function getActiveSessions(' . ($kind === 'other' ? 'array|int' : $kind) . ' $id): array { ' . str_replace('new Run', 'new \Run', $body) . ' } }');
    }
    require __DIR__ . '/../../lib/Service/TextSessions.php';
    $container = new class implements Psr\Container\ContainerInterface { public function get(string $id) { return new $id(); } };
    $logger = new class implements Psr\Log\LoggerInterface { public function warning($message, array $context = []) {} };
    $sessions = new TextSessions($container, $logger);
    $found = [$sessions->isOpen(7), $sessions->isOpen(7, 'anna'), $sessions->isOpen(7, 'ben'), $sessions->isOpen(8)];
    // Without Text nothing is open; if it does not answer, everything counts as open
    $expected = match ($kind) { 'none' => [false, false, false, false], 'other' => [true, true, true, true], default => [true, false, true, false] };
    echo $found === $expected ? 'ok   ' : 'FAIL ', $kind, "\n";
    exit($found === $expected ? 0 : 1);
}
