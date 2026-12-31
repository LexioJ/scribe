import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { warn } from './logger.js'

/**
 * The right spellings as they are now: somebody may have entered one in the settings since this page was opened.
 *
 * @returns {Promise<Array<{word: string, heard: string[]}>|null>} null if the server does not say
 */
export async function loadOwnWords() {
    try {
        const { data } = await axios.get(generateUrl('/apps/scribe/api/settings'))
        return Array.isArray(data?.allWords) ? data.allWords : null
    } catch (err) {
        warn('Could not read the own words again', err)
        return null
    }
}
