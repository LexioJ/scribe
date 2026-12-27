/**
 * Scribe Logger Utility
 *
 * Provides structured logging for the Scribe Nextcloud app with:
 * - Development mode support
 * - Production-safe logging
 * - Nextcloud integration when available
 */

// Debug mode flag - can be toggled via localStorage for debugging
let isDebugMode = false

// Check if we're in development mode
const isDev = import.meta.env.DEV

// Check localStorage for debug mode override (for production debugging)
try {
	isDebugMode = localStorage.getItem('scribe_debug') === 'true'
} catch {
	// localStorage might not be available
}

/**
 * Enable or disable debug mode
 * @param {boolean} enabled
 */
export function setDebugMode(enabled) {
	isDebugMode = enabled
	try {
		localStorage.setItem('scribe_debug', enabled.toString())
	} catch {
		// localStorage might not be available
	}
}

/**
 * Log debug messages (only in debug mode or development)
 * @param {string} message - Log message
 * @param {...any} args - Additional arguments to log
 */
export function debug(message, ...args) {
	if (isDev || isDebugMode) {
		console.debug(`[Scribe] ${message}`, ...args)
	}
}

/**
 * Log informational messages
 * @param {string} message - Log message
 * @param {...any} args - Additional arguments to log
 */
export function info(message, ...args) {
	if (isDev || isDebugMode) {
		console.info(`[Scribe] ${message}`, ...args)
	}
}

/**
 * Log warnings (always shown)
 * @param {string} message - Warning message
 * @param {...any} args - Additional arguments to log
 */
export function warn(message, ...args) {
	console.warn(`[Scribe] ${message}`, ...args)
}

/**
 * Log errors (always shown)
 * @param {string} message - Error message
 * @param {Error|any} error - Error object or additional context
 * @param {...any} args - Additional arguments to log
 */
export function error(message, error, ...args) {
	console.error(`[Scribe] ${message}`, error, ...args)

	// Send to Nextcloud logger if available
	if (window.OCA?.Scribe?.logger) {
		try {
			window.OCA.Scribe.logger.error(message, error)
		} catch {
			// Nextcloud logger failed, already logged to console
		}
	}
}

/**
 * Log WebSocket messages (debug only)
 * @param {string} direction - 'IN' or 'OUT'
 * @param {string} type - Message type
 * @param {any} data - Message data
 */
export function websocket(direction, type, data) {
	if (isDev || isDebugMode) {
		console.debug(`[Scribe WS] ${direction} ${type}`, data)
	}
}

/**
 * Log audio capture events (debug only)
 * @param {string} event - Event name
 * @param {any} data - Event data
 */
export function audio(event, data) {
	if (isDev || isDebugMode) {
		console.debug(`[Scribe Audio] ${event}`, data)
	}
}

/**
 * Log Text editor operations (debug only)
 * @param {string} operation - Operation name
 * @param {any} data - Operation data
 */
export function editor(operation, data) {
	if (isDev || isDebugMode) {
		console.debug(`[Scribe Editor] ${operation}`, data)
	}
}

/**
 * Log buffer operations (debug only)
 * @param {string} operation - Operation name
 * @param {any} data - Operation data
 */
export function buffer(operation, data) {
	if (isDev || isDebugMode) {
		console.debug(`[Scribe Buffer] ${operation}`, data)
	}
}

export default {
	debug,
	info,
	warn,
	error,
	websocket,
	audio,
	editor,
	buffer,
	setDebugMode,
}
