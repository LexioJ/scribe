import { loadState } from '@nextcloud/initial-state'
import { LANGUAGE_CODES } from './languages.js'
import { Purpose } from './purposes.js'

const STORAGE_KEY = 'scribe_start_options'

function defaultLanguage() {
    const code = (loadState('scribe', 'config', {}).language || 'en').toLowerCase().split(/[-_]/)[0]
    return LANGUAGE_CODES.includes(code) ? code : 'en'
}

/** What this user chose for the last recording: { source, keep, language } */
export function readStartChoice() {
    const choice = { source: 'microphone', keep: 'text', language: defaultLanguage() }
    try {
        const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {}
        if (['microphone', 'tab', 'both'].includes(stored.source)) choice.source = stored.source
        if (['text', 'text-audio', 'audio'].includes(stored.keep)) choice.keep = stored.keep
        // Changing the default in the settings overrides the last choice made here
        if (LANGUAGE_CODES.includes(stored.language) && stored.defaultLanguage === defaultLanguage()) choice.language = stored.language
    } catch { /* nothing to read */ }
    return choice
}

export function rememberStartChoice(choice) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...choice, defaultLanguage: defaultLanguage() }))
    } catch { /* private mode: simply not remembered */ }
}

/**
 * What is really kept. Reading along never keeps any sound: the people present have agreed to that, whatever was chosen
 * for the last meeting. A dictation is about text; "audio only" makes sense for meetings.
 */
export function soundToKeep(purpose, keep) {
    if (purpose === Purpose.CAPTIONS) return 'text'
    return purpose === Purpose.DICTATION && keep === 'audio' ? 'text-audio' : keep
}
