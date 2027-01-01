// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../src/utils/letTextStore.js', () => ({ letTextStore: vi.fn() }))
vi.mock('../../src/utils/logger.js', () => ({ warn: vi.fn(), debug: vi.fn(), error: vi.fn() }))
import { letTextStore } from '../../src/utils/letTextStore.js'
import { bringText, compareWithFile, completeText, fingerprint, InUse } from '../../src/utils/unsentText.js'
import { writeMarkdown } from '../../src/utils/transcriptText.js'

const section = (name, startTime, endTime, text) => ({ name, userId: null, startTime, endTime, text })
const HEAD = { title: 'Sommerfest', moment: '31.12.2026, 08:30:37' }
const said = [section('Anna', 0, 12, 'Wir brauchen einen Saal. Der kostet 450 Euro.'), section('Ben', 12, 20, 'Ich frage nach.'), section('Anna', 21, 40, 'Danke. Bis Freitag?')]
const overview = lines => `## Übersicht\n\n#### Aufgaben\n\n${lines.map(line => `- [ ] ${line}`).join('\n')}\n\n## Mitschrift`
const text = (sections = said, more = {}) => writeMarkdown({ ...HEAD, sections, ...more })

describe('what stands in the file', () => {
    it.each([
        ['nothing', '', 'begun'],
        ['only the title and the day', text([]), 'begun'],
        ['the beginning', text(said.slice(0, 1)), 'begun'],
        ['half a sentence, and an earlier end in the heading', text([section('Anna', 0, 5, 'Wir brauchen einen')]), 'begun'],
        ['all of it', text(), 'stored'],
        ['all of it, and the time of the end', text(said, { moment: '31.12.2026, 08:30:37 – 08:31:20' }), 'stored'],
        ['all of it, as Text writes it', text().replaceAll('**', '__').replace(/\n\n/g, '\n\n\n'), 'stored'],
        ['somebody has corrected a word', text(said.with(1, section('Ben', 12, 20, 'Ich frage morgen nach.'))), 'other'],
        ['somebody has removed a sentence in the middle', text(said.with(0, section('Anna', 0, 12, 'Wir brauchen einen Saal.'))), 'other'],
        ['somebody has removed a section in the middle', text([said[0], said[2]]), 'other'],
        ['somebody has changed a number', text().replace('450', '540'), 'other'],
        ['somebody has given a name', text().replaceAll('Ben', 'Carl'), 'other'],
        ['somebody has written something below', `${text()}\n\nMeine Notiz`, 'stored'],
        ['an account is only a name during the recording, and a mention at the end', text().replaceAll('**Anna**', '@[Anna](mention://user/anna)'), 'other'],
        ['another title', text(said, { title: 'Weihnachtsfeier' }), 'stored'],
        ['another title, and only the beginning', text(said.slice(0, 1), { title: 'Weihnachtsfeier' }), 'other'],
        ['a note in the middle of all of it', text().replace('\n\n**Ben', '\n\nMeine Notiz\n\n**Ben'), 'stored'],
        ['something else', '# Einkauf\n\nMilch', 'other'],
    ])('%s', (name, content, expected) => {
        expect(compareWithFile(content, text())).toBe(expected)
    })

    it('decisions come at any time, and above what was said', () => {
        const own = text(said, { overview: overview(['Saal reservieren', 'Musik suchen', 'Einladen']) })
        expect(compareWithFile(text(said.slice(0, 2), { overview: overview(['Saal reservieren', 'Einladen']) }), own)).toBe('begun')
        expect(compareWithFile(text(said.slice(0, 2)), own)).toBe('begun')
        expect(compareWithFile(text(said.slice(0, 2), { overview: overview(['Zelt reservieren']) }), own)).toBe('other')
        expect(compareWithFile(own, own)).toBe('stored')
    })

    it('a dictation has no headings', () => {
        const own = text([section(null, 0, 9, 'Liebe Eva, danke. Bis bald.')])
        expect(compareWithFile(text([section(null, 0, 4, 'Liebe Eva,')]), own)).toBe('begun')
        expect(compareWithFile(text([section(null, 0, 4, 'Lieber Ben,')]), own)).toBe('other')
    })
})

it('what was not in the document yet comes behind it', () => {
    const rest = [section('Ben', 41, 44, 'Ja, *sicher*.')]
    expect(completeText({ markdown: text(), rest, hasNames: true })).toBe(text([...said, ...rest]))
    expect(completeText({ markdown: 'Liebe Eva,', rest, hasNames: false })).toBe('Liebe Eva,\n\nJa, \\*sicher\\*.')
    expect(completeText({ markdown: 'Liebe Eva,' })).toBe('Liebe Eva,')
})

describe('bringing it to its file', () => {
    afterEach(() => vi.unstubAllGlobals())
    /** A folder with the rules of files.keep() and files.discard(), see transcriptFiles.test.js for the real ones */
    const folder = (content) => {
        const all = new Map(content === undefined ? [] : [[7, content]])
        return {
            all,
            look: async ({ fileId }) => all.has(fileId) ? { content: all.get(fileId) } : null,
            async keep(file, own, mayReplace, isThere, guard = () => {}) {
                const now = all.get(file.fileId)
                const isFree = now !== undefined && (!now.trim() || mayReplace(now))
                if (now !== undefined && isThere()) return file
                if (isFree) guard()
                const fileId = isFree ? file.fileId : 100 + all.size
                all.set(fileId, own)
                return { ...file, fileId }
            },
            async discard({ fileId }) { if (all.get(fileId) === '') all.delete(fileId) },
        }
    }
    const state = { fileId: 7, title: 'Sommerfest', markdown: text(), rest: [], hasNames: true, isEmpty: false }
    /** What Text does with its own copy, and in which order everything happens */
    let steps
    beforeEach(() => {
        steps = []
        letTextStore.mockReset().mockImplementation(async () => { steps.push('Text') })
    })

    it('completes what has only begun. Text comes first: it may have a copy the server does not know', async () => {
        for (const content of ['', text(said.slice(0, 1))]) {
            const files = folder(content)
            const { keep } = files
            files.keep = (...all) => { steps.push('file'); return keep(...all) }
            await bringText(state, files)
            expect([...files.all]).toEqual([[7, text()]])
        }
        expect(steps).toEqual(['Text', 'file', 'Text', 'file'])
        expect(letTextStore).toHaveBeenCalledWith(7)
    })
    it('what Text had counts: everything, or what somebody else has written', async () => {
        for (const [has, result] of [[text(), [text()]], [text().replace('450', '540'), [text().replace('450', '540'), text()]]]) {
            const files = folder(text(said.slice(0, 1)))
            letTextStore.mockImplementation(async () => { files.all.set(7, has) })
            await bringText(state, files)
            expect([...files.all.values()]).toEqual(result)
        }
    })
    describe('the copy of Text may be a second newer than ours', () => {
        const older = [...said.slice(0, 2), section('Anna', 21, 23, 'Danke. Bis')]
        const own = { ...state, markdown: text(older) }
        /** @param {string} has what Text has stored */
        async function bring(has, more = {}) {
            const files = folder('')
            letTextStore.mockImplementation(async () => { files.all.set(7, has) })
            const remember = vi.fn()
            await bringText({ ...own, ...more }, files, remember)
            return { all: [...files.all.values()], remember }
        }
        it('then everything is stored already, and nobody has changed anything', async () => {
            const { all, remember } = await bring(text())
            expect(all).toEqual([text()])
            // … also for the more accurate text
            expect(remember).toHaveBeenCalledWith({ storedAs: fingerprint(text()) })
        })
        it('also in a dictation, and with an entry of the overview', async () => {
            const dictation = words => writeMarkdown({ ...HEAD, sections: [{ ...section(null, 0, 9, words) }] })
            expect((await bring(dictation('Eins kommt heute. Zwei kommt morgen.'), { markdown: dictation('Eins kommt heute. Zwei kommt'), hasNames: false })).all).toHaveLength(1)
            const withTask = sections => text(sections, { overview: overview(['Saal suchen']) })
            expect((await bring(withTask(said), { markdown: withTask(older) })).all).toHaveLength(1)
            // Our entry is missing there
            expect((await bring(text(), { markdown: withTask(older) })).all).toEqual([text(), withTask(older)])
        })
        it('but a word that is another one was changed by somebody', async () => {
            const changed = text().replace('450', '540')
            expect((await bring(changed)).all).toEqual([changed, text(older)])
        })
        it('it only holds for what Text has just stored', async () => {
            const files = folder(text())
            await bringText({ ...own, wasInText: false }, files)
            expect([...files.all.values()]).toEqual([text(), text(older)])
        })
    })

    describe('Text has put its copy and the file together, and something stands there twice', () => {
        const dictation = (...paragraphs) => writeMarkdown({ ...HEAD, sections: paragraphs.map((words, i) => section(null, i * 10, i * 10 + 9, words)) })
        const sentences = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `Das ist der Satz Nummer ${from + i}.`).join(' ')
        async function bring(has, own = text(), before = '') {
            const files = folder(before)
            letTextStore.mockImplementation(async () => { files.all.set(7, has) })
            await bringText({ ...state, markdown: own }, files)
            return [...files.all.values()]
        }
        it('ours takes its place, whichever part it is', async () => {
            expect(await bring(text([...said, ...said]))).toEqual([text()])
            expect(await bring(text([...said.slice(0, 2), ...said]))).toEqual([text()])
            const own = dictation(sentences(1, 11))
            for (const has of [dictation(sentences(1, 11), sentences(1, 11)), dictation(sentences(4, 11), sentences(1, 8)), dictation(sentences(1, 11), sentences(4, 11)), dictation(`${sentences(1, 11)} ${sentences(1, 11)}`)]) expect(await bring(has, own), has).toEqual([own])
        })
        it('also without full stops, as Chrome writes them, and where nobody writes spaces', async () => {
            for (const [one, more] of [['heute sprechen wir über das sommerfest und den saal im juli', ' danach kommt das budget'], ['今天我们讨论夏日节的场地和饮料预算还有音乐安排', '然后决定时间']]) {
                for (const [own, has] of [[one, [one, one]], [one + more, [one, one + more]], [one, [`${one} ${one}`]]]) expect(await bring(dictation(...has), dictation(own)), own).toEqual([dictation(own)])
                // … and only newer
                expect(await bring(dictation(one + more), dictation(one))).toEqual([dictation(one + more)])
            }
        })
        it('with something in it that is not ours, it stays, and ours comes beside it', async () => {
            const note = section('Ben', 50, 60, 'Das habe ich selbst dazugeschrieben.')
            const has = text([...said, ...said, note])
            expect(await bring(has)).toEqual([has, text()])
            const withEntry = text([...said, ...said], { overview: overview(['Von Paul']) })
            expect(await bring(withEntry)).toEqual([withEntry, text()])
        })
        it('a short word that somebody has really said twice is no reason', async () => {
            const [own, has] = [dictation('Wir nehmen den Saal. Ja.'), dictation('Wir nehmen den Saal. Ja. Ja.')]
            expect(await bring(has, own)).toEqual([has])
        })
        it('and one that was said twice stands there twice', async () => {
            const own = dictation(`${sentences(1, 3)} ${sentences(2, 2)}`)
            expect(await bring(own, own)).toEqual([own])
        })
    })

    it('somebody opens the transcript while Text stores: nothing is written behind their back, and it is no fault of Text', async () => {
        for (const fails of [false, true]) {
            const files = folder(text(said.slice(0, 1)))
            const before = [...files.all]
            let isOpen = false
            letTextStore.mockImplementation(async () => { isOpen = true; if (fails) throw new Error('Text') })
            const remember = vi.fn()
            await expect(bringText(state, files, remember, () => isOpen)).rejects.toBeInstanceOf(InUse)
            expect([[...files.all], remember.mock.calls]).toEqual([before, []])
        }
    })
    it('Text never had it open, or nothing is written into this file: it is left alone', async () => {
        await bringText({ ...state, wasInText: false }, folder(''))
        await bringText(state, folder(text()))
        await bringText(state, folder(text().replace('450', '540')))
        await bringText({ ...state, fileId: null }, folder())
        expect(letTextStore).not.toHaveBeenCalled()
    })
    it('Text cannot open it: it waits, says so by failing, and after the third time the file is written all the same', async () => {
        letTextStore.mockRejectedValue(new Error('404'))
        const files = folder('')
        const now = { ...state }
        const remember = change => Object.assign(now, change)
        await expect(bringText(now, files, remember)).rejects.toThrow('404')
        await expect(bringText(now, files, remember)).rejects.toThrow('404')
        expect([...files.all]).toEqual([[7, '']])
        await bringText(now, files, remember)
        expect([...files.all]).toEqual([[7, text()]])
    })
    it('without a connection it is no fault of Text, and does not count', async () => {
        const files = folder('')
        const { look } = files
        letTextStore.mockImplementation(async () => { files.look = async () => { throw new Error('Network Error') }; throw new Error('Text') })
        const remember = vi.fn()
        await expect(bringText(state, files, remember)).rejects.toThrow('Network Error')
        expect(remember).not.toHaveBeenCalled()
        files.look = look
    })
    it('leaves alone what is complete', async () => {
        const complete = text(said, { moment: '31.12.2026, 08:30:37 – 08:31:20' })
        const files = folder(complete)
        await bringText(state, files)
        expect([...files.all]).toEqual([[7, complete]])
    })
    it('what somebody has changed stays, and ours comes beside it', async () => {
        const changed = text().replace('450', '540')
        const files = folder(changed)
        await bringText(state, files)
        expect([...files.all.values()]).toEqual([changed, text()])
    })
    it('a file that is gone, or never came', async () => {
        for (const fileId of [7, null]) {
            const files = folder()
            await bringText({ ...state, fileId }, files)
            expect([...files.all.values()]).toEqual([text()])
        }
    })
    it('nothing was said: no empty file is left, but never one with something in it', async () => {
        const [empty, used] = [folder(''), folder('Meine Notiz')]
        const nothing = { ...state, markdown: text([]), isEmpty: true }
        expect([await bringText(nothing, empty), await bringText(nothing, used)]).toEqual([null, null])
        expect([[...empty.all], [...used.all]]).toEqual([[], [[7, 'Meine Notiz']]])
    })
    it('also if it is done twice', async () => {
        const files = folder('')
        await bringText(state, files)
        await bringText(state, files)
        expect([...files.all]).toEqual([[7, text()]])
    })
})
