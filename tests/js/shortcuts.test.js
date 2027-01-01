import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
import { areKeysOff, isShortcut, kindLetters, lettersForTalk, readKey, topicLetter } from '../../src/utils/shortcuts.js'
import { KINDS } from '../../src/utils/noteKinds.js'

const ENGLISH = { decision: 'd', task: 't', question: 'o', point: 'n' }
const keyOf = { decision: 'Decision', task: 'Task', question: 'Open question', point: 'Note' }
/** Translations of these letters, the others are missing */
const translated = (letters) => (app, text) => letters[KINDS.find(kind => text.includes(`“${keyOf[kind]}”`))] ?? text

describe('the four letters', () => {
    const languages = readdirSync('l10n').filter(file => file.endsWith('.json')).map(file => file.replace('.json', ''))
    // Also for every language that comes later
    it.each(languages)('%s: four different single letters, as they stand in the translation', (language) => {
        const { translations } = JSON.parse(readFileSync(`l10n/${language}.json`, 'utf8'))
        const asked = []
        const letters = Object.values(kindLetters((app, text) => { asked.push(translations[text]); return translations[text] ?? text }))
        expect(new Set(letters).size).toBe(4)
        for (const letter of letters) expect(letter).toMatch(/^\p{Ll}$/u)
        // Nothing had to be put right
        expect(letters).toEqual(asked)
    })
    it('are those the user has wished for in German', () => {
        const { translations } = JSON.parse(readFileSync('l10n/de.json', 'utf8'))
        expect(kindLetters((app, text) => translations[text])).toEqual({ decision: 'b', task: 'a', question: 'o', point: 'n' })
    })
    it.each([
        ['nothing is translated', {}, ENGLISH],
        ['a whole word', { decision: 'Beschluss', task: 'a' }, { ...ENGLISH, task: 'a' }],
        ['reserved keys', { decision: '+', task: '?', question: '1', point: ' ' }, ENGLISH],
        ['nothing at all', { decision: '', task: '-' }, ENGLISH],
        ['a capital letter and a space', { decision: 'B ', task: 'Ü' }, { ...ENGLISH, decision: 'b', task: 'ü' }],
        ['twice the same: the English one counts for the second', { decision: 'n', task: 'n', question: 'q', point: 'x' }, { decision: 'n', task: 't', question: 'q', point: 'x' }],
        ['… and none if that is taken as well', { decision: 't', task: 't' }, { ...ENGLISH, decision: 't', task: null }],
        ['a missing one never takes the letter of another one', { decision: '??', task: 'd' }, { ...ENGLISH, decision: null, task: 'd' }],
    ])('a wrong translation does no harm: %s', (what, letters, expected) => {
        expect(kindLetters(translated(letters))).toEqual(expected)
    })
})

describe('the letter for a new topic', () => {
    const files = readdirSync('l10n').filter(file => file.endsWith('.json'))
    it.each(files)('%s: a fifth one, as it stands in the translation, and free in Talk', (file) => {
        const { translations } = JSON.parse(readFileSync(`l10n/${file}`, 'utf8'))
        const translate = (app, text) => translations[text] ?? text
        const letters = kindLetters(translate)
        const letter = topicLetter(letters, translate)
        expect(letter).toBe(translations['One letter: the key for “New topic” (p in English)'])
        expect(Object.values(letters)).not.toContain(letter)
        expect('fcmvr'.includes(letter)).toBe(false)
    })
    it('is T in German and P in English, where T stays the task', () => {
        const of = (file) => { const { translations } = JSON.parse(readFileSync(`l10n/${file}.json`, 'utf8')); const translate = (app, text) => translations[text]; return topicLetter(kindLetters(translate), translate) }
        expect([of('de'), of('de_DE'), of('en')]).toEqual(['t', 't', 'p'])
        expect(kindLetters().task).toBe('t')
    })
    it.each([['t', 'p'], ['', 'p'], ['Thema', 'p'], ['+', 'p'], ['s', 's'], ['S ', 's']])('translated as “%s” beside the English four it is %s: none of them gives way', (wanted, letter) => {
        expect(topicLetter(ENGLISH, () => wanted)).toBe(letter)
    })
    it('none is left', () => {
        expect(topicLetter({ ...ENGLISH, point: 'p' }, () => 't')).toBe(null)
        expect(readKey({ key: 'p', code: 'KeyP' }, { ...ENGLISH, topic: null })).toBe(null)
        expect(readKey({ key: 'π', code: 'KeyP' }, { ...ENGLISH, topic: 'p' })).toEqual({ name: 'topic' })
    })
})

describe('the letters in Talk', () => {
    it.each([
        ['Italian “compito”', { task: 'c' }, ENGLISH],
        ['French “remarque”', { point: 'r', decision: 'd' }, ENGLISH],
        ['every key of Talk', { decision: 'f', task: 'm', question: 'v', point: 'r' }, ENGLISH],
        ['no letter of a to z: nobody knows where it lies on the keyboard', { decision: 'μ', task: 'ü' }, ENGLISH],
        ['all others stay', { decision: 'b', task: 'a' }, { ...ENGLISH, decision: 'b', task: 'a' }],
    ])('%s', (what, letters, expected) => expect(lettersForTalk(translated(letters))).toEqual({ ...expected, topic: 'p' }))
    it.each(readdirSync('l10n').filter(file => file.endsWith('.json')))('%s: the same ones as in the app', (file) => {
        const { translations } = JSON.parse(readFileSync(`l10n/${file}`, 'utf8'))
        expect(lettersForTalk((app, text) => translations[text] ?? text)).toEqual(withTopic((app, text) => translations[text] ?? text))
    })
    it('the one for a new topic gives way to Talk, and never takes one of the four', () => {
        const topic = 'One letter: the key for “New topic” (p in English)'
        const find = (letter, letters = {}) => lettersForTalk((app, text) => text === topic ? letter : translated(letters)(app, text)).topic
        expect([find('m'), find('s'), find('t'), find('p', { point: 'p' })]).toEqual(['p', 's', 'p', null])
    })
})
function withTopic(translate) {
    const letters = kindLetters(translate)
    return { ...letters, topic: topicLetter(letters, translate) }
}

describe('what a key stands for', () => {
    const read = (key, more = {}, letters = ENGLISH) => readKey({ key, code: '', shiftKey: false, ...more }, letters)
    it.each([
        ['+', { shiftKey: true, code: 'Equal' }, { name: 'add' }], // American
        ['+', { code: 'BracketRight' }, { name: 'add' }], // German
        ['+', { code: 'NumpadAdd' }, { name: 'add' }],
        ['=', { code: 'Equal' }, { name: 'add' }],
        ['=', { code: 'Digit0', shiftKey: true }, null], // German
        ['-', { code: 'NumpadSubtract' }, { name: 'remove' }],
        ['-', { code: 'Digit6' }, { name: 'remove' }], // French
        ['?', { code: 'Minus', shiftKey: true }, { name: 'help' }],
        ['3', { code: 'Numpad3' }, { name: 'choose', number: 3 }],
        ['1', { code: 'Digit1', shiftKey: true }, { name: 'choose', number: 1 }], // French
        ['0', {}, null],
        ['d', {}, { name: 'write', kind: 'decision' }],
        ['D', {}, { name: 'write', kind: 'decision' }], // caps lock
        ['D', { shiftKey: true }, null],
        ['x', {}, null],
        ['τ', { code: 'KeyT' }, { name: 'write', kind: 'task' }], // Greek keyboard, English texts
        ['Dead', {}, null],
        ['Enter', {}, null],
    ])('%s %o', (key, more, expected) => expect(read(key, more)).toEqual(expected))
    it('a letter of the language counts before the place of the key', () => {
        expect(read('т', { code: 'KeyN' }, { decision: 'р', task: 'з', question: 'о', point: 'т' })).toEqual({ name: 'write', kind: 'point' })
    })
    it('a kind without a letter has no key', () => expect(read('q', {}, { ...ENGLISH, task: null })).toBeNull())
})

describe('whether a key is meant for the page', () => {
    afterEach(() => { document.body.innerHTML = '' })
    const isMeant = (html, options = {}) => {
        document.body.innerHTML = html
        let answer
        const listen = (event) => { answer = isShortcut(event) }
        document.addEventListener('keydown', listen, { once: true })
        document.querySelector('.here').dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true, ...options }))
        return answer
    }
    it.each(['<div class="here"></div>', '<button class="here"></button>', '<input type="radio" class="here">', '<div contenteditable="false"><p class="here"></p></div>'])('yes: %s', html => expect(isMeant(html)).toBe(true))
    it.each([
        '<input class="here">', '<input type="date" class="here">', '<textarea class="here"></textarea>', '<select class="here"></select>',
        '<div contenteditable="true"><p class="here"></p></div>', '<div contenteditable=""><p class="here"></p></div>', '<form><button class="here"></button></form>',
        '<div role="menu"><button class="here"></button></div>', '<div role="dialog"><button class="here"></button></div>', '<header id="header"><button class="here"></button></header>',
        '<button class="here"></button><div role="dialog"></div>', '<button class="here"></button><ul role="menu"></ul>',
    ])('no: %s', html => expect(isMeant(html)).toBe(false))
    it.each(['ctrlKey', 'metaKey', 'altKey', 'isComposing'])('not with %s', key => expect(isMeant('<div class="here"></div>', { [key]: true })).toBe(false))
    it('a menu that is there but hidden does not matter', () => {
        Element.prototype.checkVisibility = () => false
        expect(isMeant('<div class="here"></div><ul role="menu"></ul>')).toBe(true)
        delete Element.prototype.checkVisibility
    })
})

it('asks Nextcloud whether the user has switched all keys off', () => {
    expect(areKeysOff()).toBe(false)
    vi.stubGlobal('OCP', { Accessibility: { disableKeyboardShortcuts: () => true } })
    expect(areKeysOff()).toBe(true)
    vi.unstubAllGlobals()
})
