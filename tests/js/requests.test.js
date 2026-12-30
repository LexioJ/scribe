import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const texts = vi.hoisted(() => ({ language: 'en', german: {} }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => texts.language === 'de' ? texts.german[text] ?? text : text }))
import { buildMergePrompt, buildNotesPrompt, buildPrompt, placeholderKind } from '../../src/utils/minutes.js'
import { certainLanguage } from '../../src/utils/textLanguage.js'

texts.german = JSON.parse(readFileSync('l10n/de.json', 'utf8')).translations
const { notes, requests, suggestions } = JSON.parse(readFileSync('tests/requests.json', 'utf8'))
const speak = (language) => { texts.language = document.documentElement.lang = language }
const sectionsOf = (placeholders) => placeholders.map(placeholder => ({ name: placeholder.name, ...placeholderKind(placeholder) })).filter(({ kind }) => kind === 'ai')
afterEach(() => { speak('en'); document.documentElement.lang = '' })

/**
 * Models are sensitive to every word, and these requests have been measured with many. requests.json has them as they were before
 * Scribe looked at the language of a conversation. Whoever changes a request on purpose measures it, and then renews the file.
 */
describe('a meeting in the language of the page: the request is letter by letter the one that was measured', () => {
    it.each(requests.map(entry => [entry.file, entry]))('%s', (file, { language, placeholders, text, request, withNotes, merged }) => {
        speak(language)
        const spoken = certainLanguage(text)
        expect(spoken).toBe({ de: 'German', en: 'English' }[language])
        const sections = sectionsOf(placeholders)
        expect(buildPrompt(sections, text, {}, spoken)).toBe(request)
        expect(buildPrompt(sections, text, notes[language], spoken)).toBe(withNotes)
        expect(buildMergePrompt(sections, [text, text], {}, spoken)).toBe(merged)
        // Also if nobody knows the language, whatever the page is in
        speak(language === 'de' ? 'en' : 'de')
        expect(buildPrompt(sections, text, {}, null)).toBe(request)
    })
    it.each(suggestions.map(entry => [entry.language, entry]))('suggestions, %s', (language, { text, request }) => {
        speak(language)
        expect(buildNotesPrompt(text, certainLanguage(text))).toBe(request)
    })
})

describe('a meeting in another language than the page', () => {
    const [german, english] = ['de', 'en'].map(language => Object.fromEntries(requests.filter(entry => entry.language === language).map(entry => [entry.file.slice(3), entry])))
    beforeEach(() => { speak('de') })
    it('gets the names of the sections in its own, so the request is the one of a page in that language', () => {
        const { text, request } = english['short.docx']
        expect(buildPrompt(sectionsOf(german['short.docx'].placeholders), text, {}, 'English')).toBe(request)
        expect(buildNotesPrompt(text, 'English')).toBe(suggestions[1].request)
        speak('en')
        expect(buildPrompt(sectionsOf(english['short.docx'].placeholders), german['short.docx'].text, {}, 'German')).toBe(german['short.docx'].request)
    })
    it('… and its name, where a template has instructions of its own, or somebody has written something down', () => {
        const { text } = english['meeting.docx']
        const short = sectionsOf(german['short.docx'].placeholders)
        for (const request of [buildPrompt(sectionsOf(german['meeting.docx'].placeholders), text, {}, 'English'), buildPrompt(short, text, notes.de, 'English')]) {
            expect(request).toContain('- Write in English, the language of the conversation, also below names in another language,')
            expect(request).toMatch(/Now write the sections in English\.$/)
        }
    })
    it.each([
        'Fasse auf Deutsch zusammen.', 'Fasse auf Deutsch und Englisch zusammen.', 'Übersetze alles ins Deutsche.', 'Fasse in einfachem Deutsch zusammen.', 'Schreibe in der deutschen Sprache.',
        'Antworte immer deutsch.', 'Answer in plain German.', 'Nicht auf Englisch, sondern in der Sprache des Gesprächs', 'Welche Unterlagen müssen noch auf Englisch übersetzt werden?',
        'Auf Ukrainisch, bitte', 'Schreib es auf Thailändisch', 'Summarize it in Vietnamese',
    ])('a template may ask for one, in whatever words: nothing is added and nothing contradicts it. %s', (instruction) => {
        const { text } = english['meeting.docx']
        const request = buildPrompt([{ name: 'Kurzfassung', instruction }, ...sectionsOf([{ name: 'Beschlüsse', instruction: '' }])], text, {}, 'English')
        expect(request).toContain(`### 1 Kurzfassung\n${instruction}\n\n### 2 Decisions\n`)
        expect(request).toContain('- Write in the language of the text, in plain sentences')
        expect(request).toMatch(/=== End of transcript ===$/)
    })
})
