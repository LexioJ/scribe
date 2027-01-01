import { askSettings } from './settingsNow.js'

/**
 * The right spellings as they are now: somebody may have entered one in the settings since this page was opened.
 *
 * @returns {Promise<Array<{word: string, heard: string[]}>|null>} null if the server does not say
 */
export async function loadOwnWords() {
    const now = await askSettings()
    return Array.isArray(now?.allWords) ? now.allWords : null
}
