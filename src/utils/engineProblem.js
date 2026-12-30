import { getCurrentUser } from '@nextcloud/auth'
import { translate as t } from '@nextcloud/l10n'
import { firefoxAsks, isFirefox } from './browserPack.js'
import { isGoogleChrome } from './computerSound.js'

/** Nothing can recognize speech right now. `problem` says why, for engineProblemText() */
export class NoEngine extends Error {
    constructor(problem, cause) {
        super(`No speech recognition: ${problem}`, { cause })
        this.problem = problem
    }
}

/** Somebody does not want to wait any longer */
export class Cancelled extends Error {}

/**
 * The one reason that helps people on, of all those that were found.
 *
 * @param {Object<string, string>} reasons by engine: 'no-recognizer' | 'no-language' | 'no-pack' | 'pack-late' | 'no-model' | 'no-server' | 'offline' | 'failed'
 * @param {{transcriptionMode: string, source: string}} options
 */
export function whyNoEngine({ webspeech, transformers, whisperlivekit }, { transcriptionMode = 'auto', source = 'microphone' } = {}) {
    if (transcriptionMode === 'server') return whisperlivekit === 'no-server' ? 'no-server' : 'server-away'
    if (transformers === 'offline') return 'offline'
    if (webspeech === 'pack-late') return 'pack-late'
    // It works otherwise, so nobody has to load anything
    if (whisperlivekit === 'failed') return 'server-failed'
    // It is there, and something else is wrong
    if (transformers !== 'no-model') return 'engine'
    if (source !== 'microphone') return 'no-model'
    return !webspeech || webspeech === 'failed' ? 'engine' : webspeech
}

export const isAdmin = () => getCurrentUser()?.isAdmin === true
/** Who can do something about it. Loading Whisper helps in every browser. */
export const whisperHelp = () => isAdmin()
    ? t('scribe', 'Load Whisper in the administration settings of Scribe.')
    : t('scribe', 'Your administration can load Whisper in the settings of Scribe.')
/** Brave and Firefox ask before they load it, and "no" is the same answer as a lost connection */
export const packHelp = () => t('scribe', 'Check your connection, try again, and allow it if your browser asks.')
const chromeHelp = () => t('scribe', 'Or use Chrome on a computer.')

/**
 * What people read while the browser gets its language pack ready, for the bar of a recording and for calls. Only Chrome loads
 * it without a question. The others load nothing until somebody has said yes, and do not tell when that was: so the same words
 * have to be right before and after it.
 *
 * @returns {string|null} null in Chrome: it is loading already
 */
export function packQuestion() {
    if (isGoogleChrome()) return null
    return isFirefox() ? firefoxAsks() : t('scribe', 'Your browser may ask whether it may load its speech recognition. This happens only once.')
}

/** @returns {{name: string, description: string, needsWhisper: boolean}|undefined} what is wrong, and what helps */
export function engineProblemText(problem) {
    const texts = {
        'no-model': [t('scribe', 'The sound of a tab or the computer needs Whisper, which is not loaded yet'), whisperHelp()],
        'no-recognizer': [t('scribe', 'This browser cannot recognize speech yet'), `${whisperHelp()} ${chromeHelp()}`],
        'no-language': [t('scribe', 'This browser does not recognize the chosen language'), whisperHelp()],
        'no-pack': [t('scribe', 'The language pack of the browser could not be loaded'), `${packHelp()} ${whisperHelp()}`],
        'pack-late': [t('scribe', 'The language pack of the browser is not there yet'), t('scribe', 'The browser may still be loading it. Try again in a few minutes.')],
        offline: [t('scribe', 'There is no connection'), t('scribe', 'Check your connection and try again.')],
        'server-away': [t('scribe', 'The server for speech recognition does not answer'), t('scribe', 'Try again later, or allow recognition on this device in your settings of Scribe.')],
        'server-failed': [t('scribe', 'The server for speech recognition does not answer'), t('scribe', 'Please try again. If it keeps happening, ask your administration to check the Scribe settings.')],
        'no-server': [t('scribe', 'There is no server for speech recognition'), t('scribe', 'Allow recognition on this device in your settings of Scribe.')],
    }
    const [name, description] = texts[problem] ?? []
    return name && { name, description, needsWhisper: ['no-model', 'no-recognizer', 'no-language', 'no-pack'].includes(problem) }
}

/** What has become of the language pack somebody did not wait for, see `pack` in languagePack.js */
export const packText = (state) => ({
    loading: t('scribe', 'The browser is still loading its language pack. It will be ready in a few minutes.'),
    unsure: t('scribe', 'The language pack is not there yet. The browser may still be loading it.'),
    ready: t('scribe', 'The language pack is there. You can start now.'),
    failed: `${t('scribe', 'The language pack of the browser could not be loaded')}. ${packHelp()}`,
}[state] ?? '')
