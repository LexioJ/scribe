<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCP\Files\InvalidPathException;

/**
 * Path validation utility to prevent path traversal attacks
 */
class PathValidator {
	/**
	 * Maximum path length to prevent DoS
	 */
	private const MAX_PATH_LENGTH = 500;

	/**
	 * Validate and sanitize a folder path
	 *
	 * @param string $path The path to validate
	 * @return string The validated and normalized path
	 * @throws InvalidPathException If path is invalid
	 */
	public function validateFolder(string $path): string {
		// Check for empty path
		if (trim($path) === '') {
			throw new InvalidPathException('Path cannot be empty');
		}

		// Check path length
		if (strlen($path) > self::MAX_PATH_LENGTH) {
			throw new InvalidPathException('Path exceeds maximum length');
		}

		// Check for path traversal attempts
		if (str_contains($path, '..')) {
			throw new InvalidPathException('Path traversal detected');
		}

		// Check for null bytes
		if (str_contains($path, "\0")) {
			throw new InvalidPathException('Null byte detected in path');
		}

		// Check for URL encoding tricks
		$decoded = urldecode($path);
		if ($decoded !== $path && str_contains($decoded, '..')) {
			throw new InvalidPathException('Encoded path traversal detected');
		}

		// Normalize path separators
		$normalized = str_replace('\\', '/', $path);

		// Remove leading/trailing slashes and spaces
		$normalized = trim($normalized, '/ ');

		// Check for absolute paths (should be relative to user folder)
		if (str_starts_with($normalized, '/') || preg_match('/^[a-zA-Z]:/', $normalized)) {
			throw new InvalidPathException('Absolute paths are not allowed');
		}

		// Check for suspicious patterns
		if (preg_match('/[<>:"|?*]/', $normalized)) {
			throw new InvalidPathException('Path contains invalid characters');
		}

		// Ensure path doesn't start with dot (hidden file/directory)
		if (str_starts_with($normalized, '.')) {
			throw new InvalidPathException('Hidden paths are not allowed');
		}

		// Validate each path segment
		$segments = explode('/', $normalized);
		foreach ($segments as $segment) {
			$this->validatePathSegment($segment);
		}

		// Reconstruct path with leading slash for Nextcloud
		return '/' . $normalized;
	}

	/**
	 * Validate a single path segment
	 *
	 * @param string $segment The path segment to validate
	 * @throws InvalidPathException If segment is invalid
	 */
	private function validatePathSegment(string $segment): void {
		// Check for empty segments (from double slashes)
		if ($segment === '') {
			throw new InvalidPathException('Empty path segment detected');
		}

		// Check segment length
		if (strlen($segment) > 255) {
			throw new InvalidPathException('Path segment exceeds maximum length');
		}

		// Check for reserved names (Windows)
		$reserved = ['CON', 'PRN', 'AUX', 'NUL', 'COM1', 'COM2', 'COM3', 'COM4',
		             'COM5', 'COM6', 'COM7', 'COM8', 'COM9', 'LPT1', 'LPT2',
		             'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'];
		$upperSegment = strtoupper($segment);
		if (in_array($upperSegment, $reserved, true)) {
			throw new InvalidPathException('Reserved path segment detected');
		}

		// Check for segment starting/ending with space or dot
		if (str_starts_with($segment, ' ') || str_ends_with($segment, ' ') ||
		    str_starts_with($segment, '.') || str_ends_with($segment, '.')) {
			throw new InvalidPathException('Path segment has invalid leading/trailing characters');
		}
	}
}
