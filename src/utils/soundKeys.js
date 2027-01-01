/**
 * Two keys for the sound that work while somebody writes: Ctrl and "." plays and stops, Ctrl and "," goes back. Ctrl on the Mac as
 * well: ⌘ and "," opens the settings of the browser there.
 *
 * What counts is the character, not the place of the key: it is what stands on the button. In French the full stop needs Shift, so
 * Shift does not matter. Where neither can be typed with a single key, as in Arabic, it is the two places beside each other, without Shift.
 */
const KEYS = { '.': 'play', ',': 'back' }
const PLACES = { Period: 'play', Comma: 'back' }
const isForeign = (key) => key.length === 1 && key > '\u024f'

/** @param {KeyboardEvent} event @returns {'play'|'back'|null} */
export function readSoundKey(event) {
    // 229: a character is being composed, and the browser does not say which
    if (event.isComposing || event.keyCode === 229) return null
    // AltGr is Ctrl and Alt on Windows
    if (!event.ctrlKey || event.altKey || event.metaKey || event.getModifierState?.('AltGraph')) return null
    return KEYS[event.key] ?? (isForeign(event.key) && !event.shiftKey ? PLACES[event.code] ?? null : null)
}

export const isMac = () => /mac/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? '')
/** As it stands on the key. Not translated by t(): it is the keyboard, not the page, and German keyboards say Strg. */
export const ctrlName = () => isMac() ? 'ctrl' : document.documentElement.lang?.startsWith('de') ? 'Strg' : 'Ctrl'
export const soundKeyNames = () => ({ play: [ctrlName(), '.'], back: [ctrlName(), ','] })
