import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findAgain, findHits, readPlace, toRange } from '../../src/utils/findInText.js'

let root
const show = (html) => { root.innerHTML = html }
const find = words => findHits(root, words).map(hit => String(toRange(hit)))
beforeEach(() => { root = document.body.appendChild(document.createElement('div')) })
afterEach(() => root.remove())

describe('what is found', () => {
    const inText = (text, words) => { show('<p></p>'); root.firstChild.textContent = text; return find(words) }
    it.each([
        ['Der Strom, der strom und die Stromrechnung.', 'STROM', ['Strom', 'strom', 'Strom']],
        ['1.250,50 Euro (rund)', '1.250,50 Euro (', ['1.250,50 Euro (']],
        ['Zehn   Euro\u00A0mehr', 'zehn euro mehr', ['Zehn   Euro\u00A0mehr']],
        // As the search of the browser does it: signs above a letter do not count
        ['Müller, Mueller, Muller, Möller', 'muller', ['Müller', 'Muller']],
        ['Müller, Mueller, Muller, Möller', 'Müller', ['Müller', 'Mueller', 'Muller']],
        ['Müller, Mueller, Muller, Möller', 'mueller', ['Müller', 'Mueller']],
        ['Mu\u0308ller und Rene\u0301', 'Müller', ['Mu\u0308ller']],
        ['René und Rene', 'rene', ['René', 'Rene']],
        ['Straße, Strasse, STRASSE', 'strasse', ['Straße', 'Strasse', 'STRASSE']],
        ['Straße, Strasse', 'Straße', ['Straße', 'Strasse']],
        ['aaaa', 'aa', ['aa', 'aa']],
        ['Привет, привет', 'ПРИВЕТ', ['Привет', 'привет']],
        ['Nichts davon', 'Strom', []], ['Etwas', '  ', []], ['a.b', '.', ['.']], ['E-Mail / Post', 'e-mail / p', ['E-Mail / P']], ['Ein \\ und [x]', '[x]', ['[x]']],
    ])('%s: “%s”', (text, words, expected) => expect(inText(text, words)).toEqual(expected))

    it('goes across bold words and mentions, but not across paragraphs', () => {
        show('<p>Der <strong>Str</strong>om <em>kostet</em> viel.</p><p>Und wie</p><p>viel?</p>')
        expect(find('strom kostet viel')).toEqual(['Strom kostet viel'])
        expect(find('wie viel')).toEqual([])
    })
    it('reads neither the letters of an avatar nor the names at the cursors of others', () => {
        show('<p>Danke <span class="mention"><span class="user-bubble__avatar">AB</span><span class="user-bubble__title">Anna Berger</span></span>, <span class="collaboration-carets__caret">Eva</span>gut.</p>')
        expect(find('Danke Anna Berger, gut.')).toHaveLength(1)
        expect(find('Eva')).toEqual([])
        expect(find('AB')).toEqual([])
    })
    it('looks everywhere in the document, each place once', () => {
        show('<h1>Strom</h1><h3>Strom</h3><ul><li><p>Strom</p></li></ul><table><tr><td><p>Strom</p></td></tr></table><p>Strom</p>')
        expect(find('strom')).toHaveLength(5)
    })
    it('finds a thousand hits, each at its own place', () => {
        show('<p>Der <b>Strom</b> kostet heuer viel, sagt der Strom.</p>'.repeat(500))
        const hits = findHits(root, 'strom')
        expect(hits).toHaveLength(1000)
        expect(hits.at(-1)).toMatchObject({ paragraph: root.lastChild, from: 38, to: 43 })
    })
})

describe('where a hit stands', () => {
    beforeEach(() => show(`<h1>Sitzung</h1><p><strong>Aufgaben</strong></p><ul><li><p>Strom ablesen</p></li></ul>
        <p><strong>Peter Wolf</strong> <em>(00:01:38 - 00:01:43)</em></p><p>Das ist wenig. Siebenhundert Euro kostet uns der Strom. Mehr nicht.</p><h3>Zelt</h3><p><strong>Hanna</strong> <em>(01:02:03 - 01:02:10)</em></p><p>Der Strom?</p>`))
    it('says who, when, and the sentence', () => {
        expect(findHits(root, 'Strom').map(hit => readPlace(root, hit))).toEqual([
            { name: '', start: null, sentence: 'Strom ablesen' },
            { name: 'Peter Wolf', start: 98, sentence: 'Siebenhundert Euro kostet uns der Strom.' },
            { name: 'Hanna', start: 3723, sentence: 'Der Strom?' },
        ])
    })
    it('a name is found as well, and stands at its own time', () => {
        const [hit] = findHits(root, 'Peter')
        expect(readPlace(root, hit)).toEqual({ name: 'Peter Wolf', start: 98, sentence: '' })
    })
})

describe('while somebody writes', () => {
    const change = (find) => {
        show('<p>Strom eins</p><p>Strom zwei und Strom drei</p><p>Strom vier</p>')
        const before = findHits(root, 'Strom')
        find(root.children)
        const now = findHits(root, 'Strom')
        const i = findAgain(now, before[2], 2)
        return i < 0 ? null : now[i].paragraph.textContent.slice(now[i].from)
    }
    it('stays at its hit', () => {
        expect(change(([first]) => { first.textContent = 'Strom, Strom, Strom' })).toBe('Strom drei')
        expect(change(([, second]) => { second.textContent = 'Der Strom zwei und Strom drei' })).toBe('Strom drei')
        expect(change(([first]) => first.remove())).toBe('Strom drei')
    })
    it('goes to the one behind it if it is gone, and to the last one if there is none behind it', () => {
        expect(change(([, second]) => { second.textContent = 'Nichts mehr' })).toBe('Strom vier')
        expect(change(([, second, third]) => { second.textContent = third.textContent = 'Nichts' })).toBe('Strom eins')
        expect(change(([, second]) => second.remove())).toBe('Strom vier')
        expect(change(() => { root.innerHTML = '<p>Strom neu</p>' })).toBe('Strom neu')
        expect(change(() => { root.innerHTML = '' })).toBe(null)
    })
})
