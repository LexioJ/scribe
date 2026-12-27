/**
 * Consolidated validation and sanitization utilities for Scribe Nextcloud app
 * Merged from sanitize.js and validators.js to resolve duplication
 * Prevents XSS attacks and validates all user input
 */

/**
 * Maximum lengths to prevent DoS attacks
 */
const MAX_LENGTHS = {
    SPEAKER_NAME: 100,
    SPEAKER_ID: 10,
    TEXT_CONTENT: 100000,
    FOLDER_PATH: 500,
    FILENAME: 255,
    USER_ID: 64,
    DISPLAY_NAME: 255
}

/**
 * Escape HTML special characters to prevent XSS
 * @param {string} text - Text to escape
 * @returns {string} Escaped text safe for HTML display
 */
export function escapeHTML(text) {
    if (typeof text !== 'string') {
        return ''
    }

    const div = document.createElement('div')
    div.textContent = text
    return div.innerHTML
}

/**
 * Validate and sanitize speaker name
 * - Reject malicious content (scripts, iframes, etc.)
 * - Limit length to prevent DoS
 * - Remove null bytes and control characters
 * @param {string} name - Raw speaker name
 * @returns {object} { sanitized: string, valid: boolean, error: string|null }
 */
export function validateSpeakerName(name) {
    if (typeof name !== 'string') {
        return { sanitized: '', valid: false, error: 'Name must be a string' }
    }

    // Check length limits
    const maxLength = MAX_LENGTHS.SPEAKER_NAME
    if (name.length > maxLength) {
        return {
            sanitized: '',
            valid: false,
            error: `Name exceeds maximum length of ${maxLength} characters`
        }
    }

    // Check for null bytes
    if (name.includes('\0')) {
        return { sanitized: '', valid: false, error: 'Name cannot contain null bytes' }
    }

    // Check for control characters (except common whitespace)
    const hasControlChars = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(name)
    if (hasControlChars) {
        return { sanitized: '', valid: false, error: 'Name contains invalid control characters' }
    }

    // Check for obvious XSS patterns
    const xssPatterns = [
        /<script/i,
        /javascript:/i,
        /on\w+\s*=/i, // Event handlers like onclick=
        /<iframe/i,
        /<embed/i,
        /<object/i,
        /<link/i,
        /<meta/i,
        /<style/i,
        /fromCharCode/i,
        /&#/,
        /&#x/,
        /eval\s*\(/i,
        /expression\s*\(/i
    ]

    for (const pattern of xssPatterns) {
        if (pattern.test(name)) {
            return {
                sanitized: '',
                valid: false,
                error: 'Name contains potentially malicious content'
            }
        }
    }

    // Not escaped: names are only ever shown as text, or escaped where HTML is built
    const sanitized = name.trim()

    // Verify sanitization didn't result in empty string
    if (sanitized.length === 0) {
        return { sanitized: '', valid: false, error: 'Name cannot be empty after sanitization' }
    }

    return { sanitized, valid: true, error: null }
}

/**
 * Validate and sanitize transcription text
 * - More permissive than speaker names (can contain quotes, etc.)
 * - Still prevents script injection and control characters
 * @param {string} text - Raw transcription text
 * @returns {object} { sanitized: string, valid: boolean, error: string|null }
 */
export function validateTranscriptText(text) {
    if (typeof text !== 'string') {
        return { sanitized: '', valid: false, error: 'Text must be a string' }
    }

    // Check length limits (transcription can be longer)
    const maxLength = MAX_LENGTHS.TEXT_CONTENT
    if (text.length > maxLength) {
        return {
            sanitized: '',
            valid: false,
            error: `Text exceeds maximum length of ${maxLength} characters`
        }
    }

    // Check for null bytes
    if (text.includes('\0')) {
        return { sanitized: '', valid: false, error: 'Text cannot contain null bytes' }
    }

    // Check for dangerous control characters
    const hasDangerousControlChars = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(text)
    if (hasDangerousControlChars) {
        return { sanitized: '', valid: false, error: 'Text contains invalid control characters' }
    }

    // Check for XSS patterns
    const xssPatterns = [
        /<script/i,
        /javascript:/i,
        /on\w+\s*=/i,
        /<iframe/i,
        /<embed/i,
        /<object/i,
        /fromCharCode/i,
        /eval\s*\(/i,
        /expression\s*\(/i
    ]

    for (const pattern of xssPatterns) {
        if (pattern.test(text)) {
            return {
                sanitized: '',
                valid: false,
                error: 'Text contains potentially malicious content'
            }
        }
    }

    // Not escaped, see validateSpeakerName()
    const sanitized = text.trim()

    return { sanitized, valid: true, error: null }
}

/**
 * Sanitize user ID from Nextcloud
 * @param {string} userId - User ID
 * @returns {string} Sanitized user ID or empty string if invalid
 */
export function sanitizeUserId(userId) {
    if (typeof userId !== 'string') {
        return ''
    }

    // What Nextcloud allows, e.g. mail addresses from a directory service
    const validIdPattern = /^[a-zA-Z0-9 _.@'-]+$/

    if (!validIdPattern.test(userId)) {
        return ''
    }

    // Check length
    if (userId.length > MAX_LENGTHS.USER_ID) {
        return ''
    }

    return userId
}

/**
 * Sanitize speaker ID (A, B, C, D, etc. or multi-letter like AA, AB, etc.)
 * FIXED: Resolved contradiction between sanitize.js and validators.js
 * Now supports unlimited speakers (1->A, 2->B, ..., 27->AA, 28->AB, etc.)
 * @param {string} speakerId - Speaker ID
 * @returns {string} Sanitized speaker ID or empty string if invalid
 */
export function sanitizeSpeakerId(speakerId) {
    if (typeof speakerId !== 'string') {
        return ''
    }

    // Speaker IDs are uppercase letters (A, B, C, AA, AB, etc.) or -2 for silence
    const validIdPattern = /^[A-Z]+$|^-2$/

    if (!validIdPattern.test(speakerId)) {
        return ''
    }

    // Check length
    if (speakerId.length > MAX_LENGTHS.SPEAKER_ID) {
        return ''
    }

    return speakerId
}

/**
 * Validate speaker ID format (alias for sanitizeSpeakerId for backward compatibility)
 * @param {string} speakerId - The speaker ID to validate
 * @returns {boolean} - True if valid
 */
export function isValidSpeakerId(speakerId) {
    return sanitizeSpeakerId(speakerId) !== ''
}

/**
 * Validate timestamp format (HH:MM:SS or seconds as number)
 * @param {number|string} timestamp - Timestamp to validate
 * @returns {boolean} True if valid
 */
export function isValidTimestamp(timestamp) {
    // Check if number (inclusive upper bound to match capping logic)
    if (typeof timestamp === 'number') {
        return timestamp >= 0 && timestamp <= 86400 && Number.isFinite(timestamp)
    }

    // Check if HH:MM:SS format
    if (typeof timestamp === 'string') {
        const timePattern = /^([0-1]?[0-9]|2[0-3]):([0-5][0-9]):([0-5][0-9])$/
        return timePattern.test(timestamp)
    }

    return false
}

/**
 * Validate WebSocket URL
 * @param {string} url - The WebSocket URL to validate
 * @returns {boolean} - True if valid
 */
export function isValidWebSocketURL(url) {
    if (typeof url !== 'string' || url.trim() === '') {
        return false
    }

    try {
        const parsed = new URL(url)

        // Check scheme
        if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
            return false
        }

        // Check for null bytes
        if (url.includes('\0')) {
            return false
        }

        // Check hostname
        if (!parsed.hostname) {
            return false
        }

        // Check for path traversal in path
        if (parsed.pathname.includes('..')) {
            return false
        }

        return true
    } catch (e) {
        return false
    }
}

/**
 * Validate segment data from WebSocket
 * @param {object} segment - The segment to validate
 * @returns {boolean} - True if valid
 */
export function isValidSegment(segment) {
    if (!segment || typeof segment !== 'object') {
        return false
    }

    // Validate text
    if (segment.text !== undefined && typeof segment.text !== 'string') {
        return false
    }

    if (segment.text && segment.text.length > MAX_LENGTHS.TEXT_CONTENT) {
        return false
    }

    // Validate speaker
    if (segment.speaker !== undefined && typeof segment.speaker !== 'string') {
        return false
    }

    if (segment.speaker && !isValidSpeakerId(segment.speaker)) {
        return false
    }

    // Validate timestamps
    if (segment.start !== undefined && typeof segment.start !== 'number') {
        return false
    }

    if (segment.end !== undefined && typeof segment.end !== 'number') {
        return false
    }

    if (segment.start !== undefined && segment.end !== undefined && segment.start > segment.end) {
        return false
    }

    // Validate type
    if (segment.type !== undefined && segment.type !== 'silence' && segment.type !== 'segment') {
        return false
    }

    return true
}

/**
 * Sanitize folder path
 * @param {string} path - The folder path to sanitize
 * @returns {string} - Sanitized path
 * @throws {Error} - If validation fails
 */
export function sanitizeFolderPath(path) {
    if (typeof path !== 'string') {
        throw new Error('Folder path must be a string')
    }

    // Check for null bytes
    if (path.includes('\0')) {
        throw new Error('Folder path contains null byte')
    }

    // Check for path traversal
    if (path.includes('..')) {
        throw new Error('Folder path contains path traversal sequence')
    }

    // Trim whitespace and slashes
    const trimmed = path.trim().replace(/^\/+|\/+$/g, '')

    // Check length
    if (trimmed.length > MAX_LENGTHS.FOLDER_PATH) {
        throw new Error('Folder path exceeds maximum length')
    }

    return trimmed
}

/**
 * Validate filename
 * @param {string} filename - The filename to validate
 * @returns {string} - Sanitized filename
 * @throws {Error} - If validation fails
 */
export function validateFilename(filename) {
    if (typeof filename !== 'string') {
        throw new Error('Filename must be a string')
    }

    // Check for null bytes
    if (filename.includes('\0')) {
        throw new Error('Filename contains null byte')
    }

    // Check length
    if (filename.length > MAX_LENGTHS.FILENAME) {
        throw new Error('Filename exceeds maximum length')
    }

    // Remove invalid characters
    const sanitized = filename.replace(/[/\\?%*:|"<>]/g, '-')

    // Check for path traversal
    if (sanitized.includes('..')) {
        throw new Error('Filename contains path traversal sequence')
    }

    return sanitized
}

/**
 * Validate user data object from localStorage
 * @param {object} userData - The user data to validate
 * @returns {object} - Validated user data
 * @throws {Error} - If validation fails
 */
export function validateUserData(userData) {
    if (!userData || typeof userData !== 'object') {
        throw new Error('User data must be an object')
    }

    if (!userData.id || typeof userData.id !== 'string') {
        throw new Error('User ID is required and must be a string')
    }

    if (!userData.displayName || typeof userData.displayName !== 'string') {
        throw new Error('Display name is required and must be a string')
    }

    return {
        id: sanitizeUserId(userData.id),
        displayName: userData.displayName.length > MAX_LENGTHS.DISPLAY_NAME
            ? userData.displayName.substring(0, MAX_LENGTHS.DISPLAY_NAME)
            : userData.displayName
    }
}

/**
 * Safe wrapper for localStorage that sanitizes data before storage
 * @param {string} key - Storage key
 * @param {string} value - Value to store
 * @param {string} type - Type of data ('speakerName', 'userData', etc.)
 * @returns {boolean} True if successful, false otherwise
 */
export function safeLocalStorageSet(key, value, type = 'text') {
    try {
        let sanitized

        switch (type) {
            case 'speakerName':
                const result = validateSpeakerName(value)
                if (!result.valid) {
                    console.warn(`[Security] Rejected invalid speaker name for ${key}:`, result.error)
                    return false
                }
                sanitized = result.sanitized
                break
            case 'userData':
                // JSON data - validate structure
                if (typeof value === 'object') {
                    sanitized = JSON.stringify(value)
                } else {
                    sanitized = value
                }
                break
            default:
                sanitized = escapeHTML(String(value))
        }

        localStorage.setItem(key, sanitized)
        return true
    } catch (error) {
        // Sanitized error message for production
        console.error('[Security] Failed to store data in localStorage')
        return false
    }
}

/**
 * Safe wrapper for localStorage.getItem
 * @param {string} key - Storage key
 * @param {string} type - Type of data ('speakerName', 'userData', etc.)
 * @returns {string|null} Sanitized value or null
 */
export function safeLocalStorageGet(key, type = 'text') {
    try {
        const value = localStorage.getItem(key)
        if (value === null) {
            return null
        }

        switch (type) {
            case 'speakerName':
                const result = validateSpeakerName(value)
                if (!result.valid) {
                    console.warn(`[Security] Removing invalid speaker name from ${key}:`, result.error)
                    localStorage.removeItem(key)
                    return null
                }
                return result.sanitized
            case 'userData':
                return JSON.parse(value)
            default:
                return escapeHTML(value)
        }
    } catch (error) {
        // Sanitized error message for production
        console.error('[Security] Failed to read data from localStorage')
        return null
    }
}

/**
 * Strip HTML tags from text (fallback for any HTML content)
 * @param {string} html - HTML string
 * @returns {string} Plain text
 */
export function stripHTML(html) {
    if (typeof html !== 'string') {
        return ''
    }

    const div = document.createElement('div')
    div.innerHTML = html
    return div.textContent || div.innerText || ''
}

/**
 * Validate and sanitize a string from localStorage
 * localStorage data is considered untrusted
 *
 * @param {string} input - The input string to validate
 * @param {number} maxLength - Maximum allowed length
 * @param {string} fieldName - Field name for error messages
 * @returns {string} - Validated and sanitized string
 * @throws {Error} - If validation fails
 */
export function validateLocalStorageString(input, maxLength, fieldName = 'value') {
    if (typeof input !== 'string') {
        throw new Error(`${fieldName} from localStorage is not a string`)
    }

    // Check for null bytes
    if (input.includes('\0')) {
        throw new Error(`${fieldName} contains null byte`)
    }

    // Trim and check length
    const trimmed = input.trim()
    if (trimmed.length > maxLength) {
        throw new Error(`${fieldName} exceeds maximum length of ${maxLength}`)
    }

    return trimmed
}

/**
 * Safe JSON parse with validation
 * @param {string} json - JSON string to parse
 * @param {string} errorMsg - Error message for failures
 * @returns {object} - Parsed and validated object
 * @throws {Error} - If parsing or validation fails
 */
export function safeJSONParse(json, errorMsg = 'Invalid JSON data') {
    try {
        const parsed = JSON.parse(json)
        return parsed
    } catch (e) {
        throw new Error(`${errorMsg}: ${e.message}`)
    }
}
