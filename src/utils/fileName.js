import { cutToBytes } from './cutToBytes.js'

/** Nextcloud allows 250 bytes, together with a number and the extension */
const MAX_NAME_BYTES = 230

/** Remove what file systems and Nextcloud do not allow in a name. */
export function toFileName(title) {
    return cutToBytes(title.replace(/[/\\?%*:|"<>\u0000-\u001f]/g, '-').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 180), MAX_NAME_BYTES)
}
