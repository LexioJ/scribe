import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { isHeadingOf } from '../../src/utils/noteKinds.js'

function sources(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
        ? sources(join(dir, entry.name))
        : /\.(vue|js)$/.test(entry.name) ? [join(dir, entry.name)] : [])
}

const textsOf = (file) => [...readFileSync(file, 'utf8').matchAll(/\bt\(\s*'scribe'\s*,\s*(['"])((?:\\.|(?!\1).)*)\1/g)]
    .map(match => match[2].replace(/\\(['"])/g, '$1'))
const used = new Set(sources('src').flatMap(textsOf))
const load = (language) => JSON.parse(readFileSync(`l10n/${language}.json`, 'utf8')).translations

describe.each(['de', 'de_DE', 'en'])('translations: %s', (language) => {
    it('cover every text in the interface', () => {
        expect([...used].filter(text => !load(language)[text])).toEqual([])
    })

    it('are the same in both files: browsers read one, the server the other', () => {
        let registered
        const L10N = { register: (app, texts) => { registered = { app, texts } } }
        new Function('OC', readFileSync(`l10n/${language}.js`, 'utf8'))({ L10N })
        expect(registered).toEqual({ app: 'scribe', texts: load(language) })
    })

    it('keep all placeholders', () => {
        const placeholders = (text) => (text.match(/\{\w+\}/g) ?? []).sort()
        const broken = Object.entries(load(language)).filter(([key, value]) => `${placeholders(key)}` !== `${placeholders(value)}`)
        expect(broken).toEqual([])
    })
})

it.each(['de', 'de_DE', 'en'])('texts for users use the name of the platform instead of "Nextcloud": %s', (language) => {
    const forUsers = sources('src').filter(file => !/Admin\w+\.vue$/.test(file)).flatMap(textsOf)
    expect(forUsers.length).toBeGreaterThan(500)
    expect(forUsers.filter(text => /Nextcloud/i.test(text + load(language)[text]))).toEqual([])
})

it('German with "Sie" never says "du"', () => {
    const PRONOUNS = /(?<!\p{L})(?:du|dich|dir|dein\p{L}*|euch|euer|eure\p{L}*)(?!\p{L})/iu
    // Orders at the beginning of a sentence. The two versions are often translated together, and one of them gets forgotten.
    const ORDERS = /(?:^|[.:!?] |[Bb]itte )(?:Trage|Trenne|Wähle|Prüfe|Gib|Öffne|Klicke|Lade|Nutze|Stelle|Starte|Schalte|Erlaube|Versuche|Nimm|Lies|Achte|Beachte|Setze|Ändere|Lösche|Speichere|Kopiere|Teste|Füge|Schreibe|Sprich|Warte|Gehe|Drücke|Markiere|Benenne|Bestätige|Verwende|Installiere|Aktiviere|Entferne|Richte|Hole|Beende|Beginne|Erstelle|Ergänze|Korrigiere|Halte|prüfe|versuche|wähle|öffne|warte|gib|lade|bestätige)(?!\p{L})/u
    const informal = Object.values(load('de_DE')).filter(text => PRONOUNS.test(text) || ORDERS.test(text))
    expect(informal).toEqual([])
})

it('headings in documents are recognized in every language that the interface has', () => {
    const texts = { overview: 'Overview', decision: 'Decisions', task: 'Tasks', question: 'Open questions', point: 'Notes' }
    for (const language of ['de', 'de_DE', 'en']) for (const [id, text] of Object.entries(texts)) expect([language, id, isHeadingOf(id, load(language)[text])]).toEqual([language, id, true])
})
