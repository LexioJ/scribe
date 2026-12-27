<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use InvalidArgumentException;

/**
 * URL validation utility for WebSocket endpoints
 */
class URLValidator {
	/**
	 * Allowed schemes for WebSocket connections
	 */
	private const ALLOWED_SCHEMES = ['ws', 'wss'];

	/**
	 * Default ports for WebSocket schemes
	 */
	private const DEFAULT_PORTS = ['ws' => 80, 'wss' => 443];

	/**
	 * Maximum URL length to prevent DoS
	 */
	private const MAX_URL_LENGTH = 2000;

	/**
	 * Allowed special characters in path/query (percent-encoded already handled)
	 */
	private const ALLOWED_PATH_CHARS = '/a-zA-Z0-9-._~!$&\'()*+,;=:@';

	/**
	 * Validate a WebSocket URL
	 *
	 * @param string $url The URL to validate
	 * @return string The validated and normalized URL
	 * @throws InvalidArgumentException If URL is invalid
	 */
	public function validateWebSocketURL(string $url): string {
		// Check for empty URL
		if (trim($url) === '') {
			throw new InvalidArgumentException('URL cannot be empty');
		}

		// Check URL length
		if (strlen($url) > self::MAX_URL_LENGTH) {
			throw new InvalidArgumentException('URL exceeds maximum length');
		}

		// Check for null bytes
		if (str_contains($url, "\0")) {
			throw new InvalidArgumentException('Null byte detected in URL');
		}

		// Remove leading/trailing whitespace
		$url = trim($url);

		// Parse the URL
		$parsed = parse_url($url);
		if ($parsed === false) {
			throw new InvalidArgumentException('Invalid URL format');
		}

		// Validate scheme
		if (!isset($parsed['scheme'])) {
			throw new InvalidArgumentException('URL must include a scheme (ws:// or wss://)');
		}

		$scheme = strtolower($parsed['scheme']);
		if (!in_array($scheme, self::ALLOWED_SCHEMES, true)) {
			throw new InvalidArgumentException('Invalid scheme. Only ws:// and wss:// are allowed');
		}

		// Validate host
		if (!isset($parsed['host']) || $parsed['host'] === '') {
			throw new InvalidArgumentException('URL must include a valid host');
		}

		$this->validateHost($parsed['host']);

		// Validate port if present
		if (isset($parsed['port'])) {
			$this->validatePort($parsed['port']);
		}

		// Validate path if present
		if (isset($parsed['path'])) {
			$this->validatePath($parsed['path']);
		}

		// Validate query if present
		if (isset($parsed['query'])) {
			$this->validateQuery($parsed['query']);
		}

		// Check for fragment (not typically used in WebSocket URLs)
		if (isset($parsed['fragment'])) {
			throw new InvalidArgumentException('URL fragments are not allowed for WebSocket URLs');
		}

		// Normalize and return URL
		return $this->normalizeURL($parsed);
	}

	/**
	 * Validate the host portion of the URL
	 *
	 * @param string $host The host to validate
	 * @throws InvalidArgumentException If host is invalid
	 */
	private function validateHost(string $host): void {
		// Check for null bytes
		if (str_contains($host, "\0")) {
			throw new InvalidArgumentException('Null byte detected in host');
		}

		// Check for IPv6 addresses
		if (str_contains($host, ':')) {
			// Validate IPv6 format
			if (!preg_match('/^\[?[0-9a-fA-F:]+\]?$/', $host)) {
				throw new InvalidArgumentException('Invalid IPv6 address format');
			}
			return;
		}

		// Check for IPv4 addresses
		if (preg_match('/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/', $host)) {
			$parts = explode('.', $host);
			foreach ($parts as $part) {
				$num = (int)$part;
				if ($num < 0 || $num > 255) {
					throw new InvalidArgumentException('Invalid IPv4 address');
				}
			}
			return;
		}

		// Validate hostname
		if (!preg_match('/^[a-zA-Z0-9][a-zA-Z0-9-_.]*[a-zA-Z0-9]$/', $host)) {
			throw new InvalidArgumentException('Invalid hostname format');
		}

		// Check host length
		if (strlen($host) > 253) {
			throw new InvalidArgumentException('Hostname exceeds maximum length');
		}

		// Check for consecutive dots
		if (str_contains($host, '..')) {
			throw new InvalidArgumentException('Hostname contains consecutive dots');
		}

		// Check for leading/trailing dots
		if (str_starts_with($host, '.') || str_ends_with($host, '.')) {
			throw new InvalidArgumentException('Hostname cannot start or end with a dot');
		}

		// Check each label
		$labels = explode('.', $host);
		foreach ($labels as $label) {
			if (strlen($label) > 63) {
				throw new InvalidArgumentException('Hostname label exceeds maximum length');
			}
			if (str_starts_with($label, '-') || str_ends_with($label, '-')) {
				throw new InvalidArgumentException('Hostname label cannot start or end with a hyphen');
			}
		}
	}

	/**
	 * Validate the port number
	 *
	 * @param int $port The port to validate
	 * @throws InvalidArgumentException If port is invalid
	 */
	private function validatePort(int $port): void {
		if ($port < 1 || $port > 65535) {
			throw new InvalidArgumentException('Port must be between 1 and 65535');
		}
	}

	/**
	 * Validate the path portion of the URL
	 *
	 * @param string $path The path to validate
	 * @throws InvalidArgumentException If path is invalid
	 */
	private function validatePath(string $path): void {
		// Check for null bytes
		if (str_contains($path, "\0")) {
			throw new InvalidArgumentException('Null byte detected in path');
		}

		// Check for path traversal
		if (str_contains($path, '..')) {
			throw new InvalidArgumentException('Path traversal detected in URL path');
		}

		// Check for backslashes
		if (str_contains($path, '\\')) {
			throw new InvalidArgumentException('Backslashes not allowed in URL path');
		}

		// Validate path characters (basic check)
		if (!preg_match('#^[' . self::ALLOWED_PATH_CHARS . ']*$#u', $path)) {
			throw new InvalidArgumentException('Invalid characters in URL path');
		}

		// Check path length
		if (strlen($path) > 500) {
			throw new InvalidArgumentException('URL path exceeds maximum length');
		}
	}

	/**
	 * Validate the query string
	 *
	 * @param string $query The query string to validate
	 * @throws InvalidArgumentException If query is invalid
	 */
	private function validateQuery(string $query): void {
		// Check for null bytes
		if (str_contains($query, "\0")) {
			throw new InvalidArgumentException('Null byte detected in query string');
		}

		// Check query length
		if (strlen($query) > 1000) {
			throw new InvalidArgumentException('Query string exceeds maximum length');
		}

		// Basic validation - no HTML tags or scripts
		if (preg_match('/<[^>]*>/', $query)) {
			throw new InvalidArgumentException('HTML tags not allowed in query string');
		}
	}

	/**
	 * Normalize the URL
	 *
	 * @param array $parsed The parsed URL components
	 * @return string The normalized URL
	 */
	private function normalizeURL(array $parsed): string {
		$scheme = $parsed['scheme'];
		$host = strtolower($parsed['host']);

		// Build URL
		$url = $scheme . '://' . $host;

		// Add port if non-default
		if (isset($parsed['port']) && $parsed['port'] !== self::DEFAULT_PORTS[$scheme]) {
			$url .= ':' . $parsed['port'];
		}

		// Add path (default to / if not present)
		$url .= $parsed['path'] ?? '/';

		// Add query if present
		if (isset($parsed['query'])) {
			$url .= '?' . $parsed['query'];
		}

		return $url;
	}
}
