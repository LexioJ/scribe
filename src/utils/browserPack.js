import { translate as t } from '@nextcloud/l10n'
import { isGoogleChrome } from './computerSound.js'

/**
 * What people have to know about the language pack of their browser. Which recognizer Scribe takes never depends on this, only
 * texts and how often it looks for the pack: with a wrong guess, somebody reads a wrong size.
 */

/** No other sign for it: "userAgentData", as in Chrome, does not exist there. Browsers made from Firefox ask the same question. */
export const isFirefox = (agent = navigator.userAgent) => /\bFirefox\/\d/.test(agent) && !/\bSeamonkey\//i.test(agent)

const isBrave = (agent = navigator.userAgentData) => Boolean(agent?.brands?.some(({ brand }) => brand === 'Brave'))

/** Firefox has one model for English and one for all other languages (Mozilla's help, December 2026). Brave says 636 MB, its next version 700. */
const FIREFOX_MB = { english: 140, others: 785 }
const isEnglish = (language) => /^en\b/i.test(language)

/** @returns {number|null} at most so much, null if nobody knows it */
export function packMegabytes(language) {
    if (isFirefox()) return isEnglish(language) ? FIREFOX_MB.english : FIREFOX_MB.others
    if (isBrave()) return 700
    return isGoogleChrome() ? 150 : null
}

/** One person has tried it, in German (December 2026), so not more than this. The model for English is another one, and much smaller. */
export const praise = (language) => isFirefox() && !isEnglish(language) ? t('scribe', 'This speech recognition is often better than Whisper.') : ''

/** While its question is open. Firefox does not tell when somebody has answered it, so the same words have to be right afterwards. */
export const firefoxAsks = () => t('scribe', 'Firefox is asking whether it may set up speech recognition. Choose "Continue" there. Loading then takes some minutes and goes on while you work elsewhere.')
