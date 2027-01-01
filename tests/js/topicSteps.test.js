import { describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { createFakeTiptap } from './fakeTiptap.js'
import { groupSections } from '../../src/utils/sections.js'
import { appendSection, listSections, writeTopic } from '../../src/utils/transcriptDocument.js'
import { listTopics } from '../../src/utils/topics.js'
import { findTopicPlace } from '../../src/utils/topicPlace.js'
import { BUSY, Direction, divideAt, divideSegments, heardIn, LIMIT, stepTopic } from '../../src/utils/topicSteps.js'
import * as others from '../../src/utils/othersWriting.js'

const { EARLIER, LATER, OUT } = Direction
const HEADER = '<h1>Runde</h1><p><em>Scribe - 25.12.2026, 10:02:00</em></p><hr>'
const time = (s) => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
const said = (name, from, to, ...text) => `<p><strong>${name}</strong> <em>(${time(from)} - ${time(to)})</em></p>${text.map(line => `<p>${line}</p>`).join('')}`
const FEST = '<h4>Fest</h4>'
const open = (html) => { const editor = createFakeTiptap(); editor.commands.setContent(HEADER + html); return editor }
const html = (editor) => editor.getHTML().replace(HEADER, '').replace(/<p><\/p>$/, '')
/** One step after the other, as useTextEditor does it */
function walker(editor, segments = []) {
    let divided = null
    return Object.assign((direction, topic = { own: 'Fest' }) => {
        const step = stepTopic(editor, topic, direction, { ...heardIn(segments), divided })
        if (typeof step === 'string') return step
        editor.view.dispatch(step.tr)
        segments = divideSegments(segments, step)
        divided = step.divided
        return step.quote
    }, { heard: () => segments })
}

describe('a topic goes up by a sentence', () => {
    const anna = said('Anna', 0, 30, 'Das Budget passt. Das ist erledigt. Kommen wir zum Fest.')
    const ben = said('Ben', 40, 50, 'Das Zelt ist bestellt.')

    it('and back again, letter for letter', () => {
        const editor = open(anna + FEST + ben), step = walker(editor)
        const seen = [html(editor)]
        expect(step(EARLIER)).toBe('Kommen wir zum Fest.')
        expect(html(editor)).toBe(`${said('Anna', 0, 19, 'Das Budget passt. Das ist erledigt.')}${FEST}${said('Anna', 19, 30, 'Kommen wir zum Fest.')}${ben}`)
        seen.push(html(editor))
        expect(step(EARLIER)).toBe('Das ist erledigt.')
        seen.push(html(editor))
        expect(step(EARLIER)).toBe('Das Budget passt.')
        // All of it is below now, so it is one section again
        expect(html(editor)).toBe(FEST + anna + ben)
        expect(step(EARLIER)).toBe(LIMIT)
        for (const before of seen.toReversed()) { step(LATER); expect(html(editor)).toBe(before) }
    })
    it('somebody else has spoken in between: the border of their section is a step', () => {
        const editor = open(anna + said('Ben', 30, 35, 'Gern.') + FEST), step = walker(editor)
        expect([step(EARLIER), html(editor)]).toEqual(['Gern.', anna + FEST + said('Ben', 30, 35, 'Gern.')])
        expect(step(EARLIER)).toBe('Kommen wir zum Fest.')
        expect(html(editor)).toContain(`Kommen wir zum Fest.</p>${said('Ben', 30, 35, 'Gern.')}`)
    })
    it('never above the topic before, which keeps its last sentence', () => {
        const editor = open(`<h3>Budget</h3>${said('Anna', 0, 9, 'Es passt. Weiter.')}${FEST}`), step = walker(editor)
        expect([step(EARLIER), step(EARLIER)]).toEqual(['Weiter.', LIMIT])
        expect(html(editor)).toBe(`<h3>Budget</h3>${said('Anna', 0, 5, 'Es passt.')}${FEST}${said('Anna', 5, 9, 'Weiter.')}`)
        expect(walker(open(`${ben}<h3>Budget</h3>${FEST}`))(EARLIER)).toBe(LIMIT)
        expect(walker(open(`<h2>Mitschrift</h2>${FEST}${ben}`))(EARLIER)).toBe(LIMIT)
        expect(walker(open(anna))(EARLIER)).toBe(LIMIT)
    })
    it('paragraphs, mentions, lists and what is bold stay what they are', () => {
        const more = said('Anna', 0, 30, 'Eins. <strong>Zwei</strong> gut.', 'Drei.').replace(/$/, '<ul><li><p>Vier</p></li></ul>')
        const editor = open(more + FEST), step = walker(editor), seen = []
        while (step(EARLIER) !== LIMIT) seen.push(html(editor))
        expect(seen).toHaveLength(4)
        expect(seen[2]).toMatch(/<p>Eins\.<\/p><h4>Fest<\/h4>.*<p><strong>Zwei<\/strong> gut\.<\/p><p>Drei\.<\/p><ul>/)
        for (let i = 0; i < 4; i++) step(LATER)
        expect(html(editor)).toBe(more + FEST)
    })
    it('a short form is no end of a sentence', () => {
        expect(walker(open(said('Anna', 0, 9, 'Passt. Dr. Kern kommt z. B. am 1. März.') + FEST))(EARLIER)).toBe('Dr. Kern kommt z. B. am 1. März.')
    })
    it('nothing else in the document is written anew', () => {
        const editor = open(ben + anna + FEST + ben), before = editor.state.doc.children
        walker(editor)(EARLIER)
        const after = editor.state.doc.children
        expect([0, 1, 2, 3, 4].every(i => after[i] === before[i])).toBe(true)
        expect([1, 2, 3].every(i => after.at(-i) === before.at(-i))).toBe(true)
    })
    it('somebody writes in the paragraph that would be divided: their words stay, and so does the heading', () => {
        const editor = open(anna + FEST), old = html(editor)
        const spy = vi.spyOn(others, 'findOthers').mockReturnValue(node => node.plainText.startsWith('Das Budget'))
        expect([walker(editor)(EARLIER), html(editor)]).toEqual([BUSY, old])
        spy.mockReturnValue(node => node.plainText.startsWith('Das Zelt'))
        expect(walker(editor)(EARLIER)).toBe('Kommen wir zum Fest.')
        spy.mockRestore()
    })
    // Text compares block by block: a paragraph that comes to another place is written anew, and what somebody else types there would go
    it.each([
        ['the whole section goes below, and they write in its first paragraph', said('Ben', 0, 9, 'Eins zwei.', 'Drei vier.'), 2, 'Eins zwei', true],
        ['… in the second one, which stays at its end', said('Ben', 0, 9, 'Eins zwei.', 'Drei vier.'), 2, 'Drei vier', false],
        ['the border is between two paragraphs, and they write in the second one', said('Ben', 0, 9, 'Eins zwei.', 'Drei vier.'), 1, 'Drei vier', true],
        ['… in the first one: rather once too often', said('Ben', 0, 9, 'Eins zwei.', 'Drei vier.'), 1, 'Eins zwei', true],
        ['in the section before, or in the one behind', anna + said('Ben', 30, 39, 'Eins zwei.') + FEST + ben, 1, 'Das', false],
        ['in the name above', said('Ben', 0, 9, 'Eins zwei.'), 1, 'Ben', true],
    ])('somebody writes in what comes to another place: %s', (name, text, steps, where, isBusy) => {
        const editor = open(text.includes('<h4>') ? text : text + FEST), step = walker(editor)
        for (let i = 1; i < steps; i++) step(EARLIER)
        const old = html(editor), spy = vi.spyOn(others, 'findOthers').mockReturnValue(node => node.plainText.startsWith(where))
        expect(step(EARLIER) === BUSY).toBe(isBusy)
        expect(html(editor) === old).toBe(isBusy)
        spy.mockRestore()
    })
    it('somebody has changed the end meanwhile: nothing is joined that does not belong together', () => {
        const editor = open(anna + FEST + ben), step = walker(editor)
        step(EARLIER)
        editor.type('Anna', 'Eva')
        step(LATER)
        expect(html(editor)).toContain('Eva</strong>')
        expect(listSections(editor).map(({ name, text }) => `${name}: ${text}`)).toEqual(['Eva: Das Budget passt. Das ist erledigt.', 'Anna: Kommen wir zum Fest.', 'Ben: Das Zelt ist bestellt.'])
        expect(html(editor)).toMatch(/Kommen wir zum Fest\.<\/p><h4>/)
    })
    it('two topics with the same name: the one that is meant', () => {
        const editor = open(anna + FEST + ben + said('Anna', 60, 70, 'So. Noch einmal.') + FEST)
        const first = editor.state.doc.children.slice(0, 5).reduce((sum, node) => sum + node.nodeSize, 0)
        expect(walker(editor)(EARLIER, { own: 'Fest', pos: first })).toBe('Kommen wir zum Fest.')
    })
    it('taken back as a whole: the section it divides is one again', () => {
        const editor = open(anna + FEST + ben), step = walker(editor)
        expect(step(OUT)).toBe(LIMIT)
        step(EARLIER); step(EARLIER); step(OUT)
        expect(html(editor)).toBe(anna + FEST + ben)
    })
})

describe('a finished transcript: up and down as far as people like', () => {
    /** As useTextEditor does it, for any of several topics */
    function free(editor, segments = []) {
        const moved = new Map()
        const at = (title) => listTopics(editor).find(topic => topic.own === title)
        const known = (title) => ({ ...heardIn(segments), divided: null, words: null, ...moved.get(title), isOver: true })
        const can = (title, direction) => stepTopic(editor, at(title), direction, known(title)) !== LIMIT
        const step = (title, direction) => {
            const done = stepTopic(editor, at(title), direction, known(title))
            if (typeof done === 'string') return done
            done.write(tr => editor.view.dispatch(tr))
            segments = divideSegments(segments, done)
            moved.set(title, { divided: done.divided, words: done.words })
            return done.quote
        }
        return { step, can, moved, at }
    }
    const letters = (editor) => listSections(editor).map(({ text }) => text).join(' ').replace(/\s+/g, ' ')
    const anna = said('Anna', 0, 30, 'Das Budget passt. Das ist erledigt. Kommen wir zum Fest.')
    const ben = said('Ben', 40, 50, 'Das Zelt ist bestellt. Es kommt am Freitag.')

    it('down through a speech and over the border to the next person, and never below the last sentence', () => {
        const editor = open(FEST + anna + ben), { step, can } = free(editor)
        expect(can('Fest', EARLIER)).toBe(false)
        expect(step('Fest', LATER)).toBe('Das ist erledigt.')
        expect(html(editor)).toBe(`${said('Anna', 0, 10, 'Das Budget passt.')}${FEST}${said('Anna', 10, 30, 'Das ist erledigt. Kommen wir zum Fest.')}${ben}`)
        expect([step('Fest', LATER), step('Fest', LATER)]).toEqual(['Kommen wir zum Fest.', 'Das Zelt ist bestellt.'])
        expect(html(editor)).toBe(anna + FEST + ben)
        expect(step('Fest', LATER)).toBe('Es kommt am Freitag.')
        const last = html(editor)
        expect([can('Fest', LATER), step('Fest', LATER), html(editor)]).toEqual([false, LIMIT, last])
        for (let i = 0; i < 4; i++) step('Fest', EARLIER)
        expect(html(editor)).toBe(FEST + anna + ben)
    })
    it('it stops before the next topic, and that one before it', () => {
        const editor = open(`<h4>Budget</h4>${anna}${FEST}${ben}`), { step, can } = free(editor)
        expect([step('Budget', LATER), step('Budget', LATER), step('Budget', LATER)]).toEqual(['Das ist erledigt.', 'Kommen wir zum Fest.', LIMIT])
        expect([can('Budget', LATER), can('Fest', EARLIER), can('Fest', LATER)]).toEqual([false, false, true])
        expect(listTopics(editor).map(({ own }) => own)).toEqual(['Budget', 'Fest'])
    })
    it('a heading somebody has put into the middle of a speech goes as well, and comes back as it was', () => {
        const whole = said('Anna', 0, 30, 'Eins. Zwei.') + FEST + '<p>Drei. Vier.</p>' + ben
        const editor = open(whole), { step } = free(editor)
        expect(step('Fest', LATER)).toBe('Vier.')
        expect(html(editor)).toMatch(/^<p>.*Anna.*<p>Eins\. Zwei\.<\/p><p>Drei\.<\/p><h4>Fest<\/h4><p>.*Anna.*<p>Vier\.<\/p>/)
        expect([step('Fest', LATER), step('Fest', EARLIER), step('Fest', EARLIER), html(editor)]).toEqual(['Das Zelt ist bestellt.', 'Vier.', 'Drei.', whole])
        expect(step('Fest', EARLIER)).toBe('Zwei.')
        step('Fest', LATER)
        expect(html(editor)).toBe(whole)
    })
    it('random transcripts with several topics: as many steps back as forth and it is the same, letter for letter, and no topic gets lost', () => {
        let seed = Number(process.env.SEED ?? 11)
        const random = (n) => (seed = (seed * 48271) % 2147483647) % n
        const parts = ['Ja.', 'Das passt so.', 'Wer macht das?', 'Ich habe zwei Zelte bestellt.', '<strong>Ganz</strong> wichtig!', 'Am 1. März geht es los.', 'also gut', 'Frag <span data-type="mention" data-id="eva" data-label="Eva">@Eva</span> bitte.']
        const names = ['Budget', 'Fest', 'Umzug']
        let moves = 0, words = 0, bare = 0
        const RUNS = Number(process.env.RUNS ?? 90)
        for (let run = 0; run < RUNS; run++) {
            let at = 0
            const text = () => Array.from({ length: 1 + random(4) }, () => parts[random(parts.length)]).join(' ')
            const open3 = names.slice(0, 1 + random(3))
            let doc = ''
            for (let i = 0, n = 3 + random(5); i < n; i++) {
                if (open3.length && random(2)) doc += `<h4>${open3.shift()}</h4>`
                const end = at + 2 + random(20)
                const lines = Array.from({ length: 1 + random(3) }, text)
                let section = said('AB'[random(2)], at, end, ...lines)
                if (open3.length && lines.length > 1 && !random(6)) { bare++; const pieces = section.split('</p><p>'); pieces.splice(1 + random(pieces.length - 1), 0, ''); section = pieces.join('</p><p>').replace('<p></p>', `<h4>${open3.shift()}</h4>`) }
                doc += section
                at = end + random(3)
            }
            const editor = open(doc), walk = free(editor)
            // A topic exactly at a word
            if (open3.length) {
                const own = editor.state.doc.children, k = own.findLastIndex(node => node.type.name === 'paragraph' && /\w+ \w+ \w+/.test(node.textContent ?? '') && !/\(\d\d:/.test(node.textContent))
                if (k > 3) {
                    const pos = own.slice(0, k).reduce((sum, node) => sum + node.nodeSize, 0)
                    editor.commands.setTextSelection?.(pos + 2 + random(own[k].content.size - 2))
                    const place = findTopicPlace(editor)
                    if (place && !place.isBegin) { const title = open3.shift(), done = divideAt(editor, place, title); if (typeof done !== 'string') { done.write(tr => editor.view.dispatch(tr)); walk.moved.set(title, { divided: done.divided, words: null }); words++ } }
                }
            }
            const topics = listTopics(editor).map(({ own }) => own)
            if (!topics.length) continue
            const spoken = letters(editor), first = html(editor)
            for (const title of topics) {
                const before = html(editor), seen = [before]
                for (const direction of random(2) ? [LATER, EARLIER] : [EARLIER, LATER]) {
                    const back = direction === LATER ? EARLIER : LATER
                    let steps = 0
                    while (steps < 10 && walk.can(title, direction)) {
                        expect(walk.step(title, direction)).not.toBe(LIMIT)
                        steps++; moves++
                        seen.push(html(editor))
                        expect([run, letters(editor)]).toEqual([run, spoken])
                        // One that had nothing below it may have got a sentence
                        expect([run, listTopics(editor).map(({ own }) => own).filter(own => topics.includes(own))]).toEqual([run, topics])
                    }
                    while (steps--) { seen.pop(); walk.step(title, back); expect([run, title, direction, html(editor)]).toEqual([run, title, direction, seen.at(-1)]) }
                }
            }
            expect(html(editor)).toBe(first)
        }
        expect([moves > RUNS * 5, words > RUNS / 20, bare > RUNS / 40]).toEqual([true, true, true])
    })
})

describe('what was heard', () => {
    const heard = (speaker, startTime, endTime, text, more) => ({ speaker, startTime, endTime, text, ...more })
    function write(segments) {
        const editor = open('')
        for (const section of groupSections(segments)) appendSection(editor, section, section.speaker)
        writeTopic(editor, 'Fest', [])
        return editor
    }
    /** Every section of the document is one of the heard ones, otherwise the next sentence would not find it */
    const isSame = (editor, segments) => expect(listSections(editor).map(({ name, start, end, text }) => [name, start, end, text]))
        .toEqual(groupSections(segments).map(({ speaker, startTime, endTime, text }) => [speaker, Math.floor(startTime), Math.floor(endTime), text]))

    it('tells the real times, and stays the same as the document', () => {
        const segments = [heard('A', 0, 4.2, 'Eins. Zwei.'), heard('A', 6.1, 9.9, 'Kommen wir zum Fest.')]
        const editor = write(segments), step = walker(editor, segments)
        step(EARLIER)
        expect(listSections(editor).map(({ start, end }) => [start, end])).toEqual([[0, 4], [6, 9]])
        isSame(editor, step.heard())
    })
    it('without full stops a step is what came at once', () => {
        const segments = [heard('A', 0, 4, 'das budget passt'), heard('A', 5, 7, 'kommen wir zum fest'), heard('A', 8, 9, 'wer kommt')]
        const step = walker(write(segments), segments)
        expect([step(EARLIER), step(EARLIER), step(EARLIER), step(EARLIER)]).toEqual(['wer kommt', 'kommen wir zum fest wer kommt', 'das budget passt kommen wir zum fest wer kommt', LIMIT])
    })
    it('random conversations, up and down at random: every state is right, and the way back leads to the beginning', () => {
        let seed = 7
        const random = (n) => (seed = (seed * 48271) % 2147483647) % n
        const parts = ['Ja.', 'Das passt so.', 'Wer macht das?', 'Ich habe', 'zwei Zelte bestellt.', 'Am 1. März geht es los.', 'gut']
        for (let run = 0; run < 300; run++) {
            let at = 0
            const segments = Array.from({ length: 2 + random(7) }, () => {
                const startTime = at += random(80) / 10
                return heard('AB'[random(2)], startTime, at += 0.5 + random(40) / 10, Array.from({ length: 1 + random(3) }, () => parts[random(parts.length)]).join(' '))
            })
            const editor = write(segments), step = walker(editor, segments), first = html(editor), text = editor.getText().match(/\S+/g).length
            let steps = 0
            for (let i = 0; i < 12; i++) {
                if (steps && random(3) === 0) { step(LATER); steps-- } else if (step(EARLIER) !== LIMIT) steps++
                isSame(editor, step.heard())
                expect(html(editor).match(/<h4>/g)).toHaveLength(1)
            }
            while (steps--) step(LATER)
            expect([run, html(editor)]).toEqual([run, first])
            expect(editor.getText().match(/\S+/g)).toHaveLength(text)
            isSame(editor, step.heard())
        }
    })
})
