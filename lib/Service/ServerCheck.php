<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

/**
 * Checks whether a WebSocket server answers.
 */
class ServerCheck {
    private const TIMEOUT_SECONDS = 5;

    /**
     * Ask for a WebSocket connection and hang up again. Only the server's
     * agreement (status 101) counts; an ordinary web server is not enough.
     *
     * @param string $url A validated ws:// or wss:// address
     */
    public function isReachable(string $url): bool {
        $parts = parse_url($url);
        if (!isset($parts['scheme'], $parts['host'])) {
            return false;
        }
        $isSecure = $parts['scheme'] === 'wss';
        $port = $parts['port'] ?? ($isSecure ? 443 : 80);
        $path = ($parts['path'] ?? '/') . (isset($parts['query']) ? '?' . $parts['query'] : '');

        $socket = @stream_socket_client(
            ($isSecure ? 'tls://' : 'tcp://') . $parts['host'] . ':' . $port,
            $errorCode,
            $errorMessage,
            self::TIMEOUT_SECONDS,
        );
        if ($socket === false) {
            return false;
        }
        stream_set_timeout($socket, self::TIMEOUT_SECONDS);
        fwrite($socket, implode("\r\n", [
            "GET $path HTTP/1.1",
            "Host: {$parts['host']}:$port",
            'Upgrade: websocket',
            'Connection: Upgrade',
            'Sec-WebSocket-Key: ' . base64_encode(random_bytes(16)),
            'Sec-WebSocket-Version: 13',
            '',
            '',
        ]));
        $statusLine = fgets($socket, 256);
        fclose($socket);
        return is_string($statusLine) && preg_match('#^HTTP/1\.[01] 101\b#', $statusLine) === 1;
    }
}
