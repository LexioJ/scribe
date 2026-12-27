/** Languages every engine can handle */
export const LANGUAGE_CODES = ['ar', 'de', 'en', 'es', 'fr', 'hi', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'zh']

/** Name of a language in the user's own language, e.g. "Deutsch" */
export function languageName(code, locale = document.documentElement.lang || undefined) {
    return new Intl.DisplayNames([locale || 'en'], { type: 'language' }).of(code) ?? code
}
