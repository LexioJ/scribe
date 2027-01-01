import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const axios = vi.hoisted(() => Object.assign(vi.fn(), { put: vi.fn(), post: vi.fn(), get: vi.fn(), delete: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key]), generateOcsUrl: path => path, generateRemoteUrl: path => `${window.location.origin}/remote.php/${path}` }))

import { useTranscriptFiles } from '../../src/composables/useTranscriptFiles.js'
import { useImport } from '../../src/composables/useImport.js'
import { findSoundOf } from '../../src/utils/soundOf.js'

const at = (...parts) => new Date(...parts).getTime() / 1000
const refuse = status => Promise.reject(Object.assign(new Error(String(status)), { response: { status } }))

describe('whether a sound with the same name comes from this recording', () => {
    const text = line => `# Jour fixe\n\n*Scribe - ${line}*\n\n---\n\nText`
    const GERMAN = '30.12.2026, 09:00:10 – 09:47:03'
    it.each([
        ['stored at the end', GERMAN, at(2026, 11, 30, 9, 47, 5), true],
        ['a long one takes its time', GERMAN, at(2026, 11, 30, 9, 58), true],
        ['another meeting on the same day', GERMAN, at(2026, 11, 30, 14, 10), false],
        ['an earlier one', GERMAN, at(2026, 11, 30, 8, 50), false],
        ['the same time a week before', GERMAN, at(2026, 11, 23, 9, 47), false],
        ['in English', '12/30/2026, 9:00:10 AM – 1:47:03 PM', at(2026, 11, 30, 13, 48), true],
        ['in English, in the morning', '12/30/2026, 1:00:10 AM – 1:47:03 AM', at(2026, 11, 30, 13, 48), false],
        ['past midnight', '30.12.2026, 23:30:00 – 00:20:00', at(2026, 11, 31, 0, 21), true],
        ['a dictation that went on the next day', '30.12.2026, 09:00:00 – 31.12.2026, 10:00:00', at(2026, 11, 31, 10, 0, 5), true],
        ['… and its first part: too uncertain', '30.12.2026, 09:00:00 – 31.12.2026, 10:00:00', at(2026, 11, 30, 9, 5), false],
        ['the meeting right before, still being sent when this one began', GERMAN, at(2026, 11, 30, 9, 1), false],
        ['the clocks differ a little', GERMAN, at(2026, 11, 30, 9, 46, 40), true],
        ['the video call was missing', `${GERMAN} · Nur das Mikrofon`, at(2026, 11, 30, 9, 48), true],
        ['no end: the computer was switched off', '30.12.2026, 09:00:10', at(2026, 11, 30, 9, 47), false],
        ['an import', '30.12.2026', at(2026, 11, 30, 9, 47), false],
        ['somebody has changed the line', 'neulich', at(2026, 11, 30, 9, 47), false],
    ])('%s', (name, line, modified, is) => expect(findSoundOf(text(line), [{ modified }]) !== null).toBe(is))
    it('the one with the same name is that of the meeting before, its own has a number', () => {
        const [before, own] = [{ modified: at(2026, 11, 30, 8, 59, 50) }, { modified: at(2026, 11, 30, 9, 47, 5) }]
        expect(findSoundOf(text(GERMAN), [before, own])).toBe(own)
    })
    it('two that fit: rather none than the wrong one', () => expect(findSoundOf(text(GERMAN), [{ modified: at(2026, 11, 30, 9, 47, 5) }, { modified: at(2026, 11, 30, 9, 50) }])).toBe(null))
    it('there is no such line', () => expect(findSoundOf('Text', [{ modified: at(2026, 11, 30, 9, 47) }])).toBe(null))
})

/** Files on the server by path, what belongs together, and what may be guessed */
let stored, sounds, guesses
const nameOf = url => decodeURIComponent(url.split('/files/anna/')[1])
const sound = (fileId, path, more = {}) => ({ fileId, path, isImport: false, mayRename: true, mayDelete: true, ...more })
const TEXT = { path: 'Scribe/Jour fixe.md', fileId: 7 }
const make = () => useTranscriptFiles({ userId: 'anna', folder: '/Scribe' })
const settle = () => new Promise(resolve => setTimeout(resolve, 20))
beforeEach(() => {
    stored = new Set(['Scribe/Jour fixe.md', 'Scribe/Jour fixe.webm'])
    sounds = [sound(8, 'Scribe/Jour fixe.webm')]
    guesses = []
    axios.mockReset().mockImplementation(async ({ method, url, headers }) => {
        if (method === 'DELETE' && !stored.delete(nameOf(url))) return refuse(404)
        if (method !== 'MOVE') return { data: '' }
        const to = nameOf(headers.Destination)
        if (stored.has(to)) return refuse(412)
        if (!stored.delete(nameOf(url))) return refuse(404)
        stored.add(to)
        for (const one of sounds) if (one.path === nameOf(url)) one.path = to
    })
    axios.get.mockReset().mockImplementation(async url => url.endsWith('/sounds')
        ? { data: { sounds: sounds.map(one => ({ ...one })), guesses } }
        : { data: { path: TEXT.path, etag: 'a', content: '# Jour fixe\n\n*Scribe - 30.12.2026, 09:00:10 – 09:47:03*\n' } })
    axios.post.mockReset().mockResolvedValue({ data: {} })
})
afterEach(() => vi.restoreAllMocks())

describe('a new title', () => {
    const rename = async (title, file = TEXT) => { const result = await make().rename(file, title); await settle(); return result }

    it('takes the sound along', async () => {
        await rename('Budget')
        expect([...stored].sort()).toEqual(['Scribe/Budget.md', 'Scribe/Budget.webm'])
    })
    it('several parts of a dictation keep their order', async () => {
        stored.add('Scribe/Jour fixe (2).webm')
        sounds.push(sound(9, 'Scribe/Jour fixe (2).webm'))
        await rename('Brief')
        expect(sounds.map(({ path }) => path)).toEqual(['Scribe/Brief.webm', 'Scribe/Brief (2).webm'])
    })
    it('never replaces another sound', async () => {
        stored.add('Scribe/Budget.webm')
        await rename('Budget')
        expect(sounds[0].path).toBe('Scribe/Budget (2).webm')
    })
    it('the sound stays in its folder and keeps its kind', async () => {
        stored.add('Ton/Jour fixe.ogg')
        sounds = [sound(8, 'Ton/Jour fixe.ogg')]
        await rename('Budget')
        expect(sounds[0].path).toBe('Ton/Budget.ogg')
    })
    it('follows the name the transcript really gets', async () => {
        stored.add('Scribe/Budget.md')
        await rename('Budget')
        expect(sounds[0].path).toBe('Scribe/Budget (2).webm')
    })
    it.each([
        ['an own name of the sound', 'Rohfassung.webm', {}],
        ['a file of their own', 'Jour fixe.webm', { isImport: true, mayRename: false }],
    ])('%s stays', async (name, file, more) => {
        stored.add(`Scribe/${file}`)
        sounds = [sound(8, `Scribe/${file}`, more)]
        await rename('Budget')
        expect(sounds[0].path).toBe(`Scribe/${file}`)
    })
    it.each([['cannot be found', () => axios.get.mockImplementation(() => refuse(500))], ['cannot be renamed', () => {
        const others = axios.getMockImplementation()
        axios.mockImplementation(options => /\.webm$/.test(options.url) ? refuse(423) : others(options))
    }]])('the transcript gets it also if the sound %s', async (name, prepare) => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        prepare()
        expect((await rename('Budget')).path).toBe('Scribe/Budget.md')
        expect(stored.has('Scribe/Jour fixe.webm')).toBe(true)
    })
    it('two titles right after each other: the sound gets the last one', async () => {
        const files = make()
        const first = await files.rename(TEXT, 'Budget')
        await files.rename({ ...TEXT, path: first.path }, 'Budget 2027')
        await settle()
        expect([...stored].sort()).toEqual(['Scribe/Budget 2027.md', 'Scribe/Budget 2027.webm'])
    })
})

describe('transcripts from before', () => {
    beforeEach(() => { sounds = [] })
    it('the sound of this recording is remembered from now on', async () => {
        guesses = [{ ...sound(8, 'Scribe/Jour fixe.webm', { mayRename: false, mayDelete: false }), modified: at(2026, 11, 30, 9, 47, 10) }]
        expect((await make().findSounds(TEXT)).map(({ fileId }) => fileId)).toEqual([8])
        expect(axios.post.mock.calls).toEqual([['/apps/scribe/api/transcripts/7/sounds', { soundId: 8, kind: 'guess' }]])
        await make().rename(TEXT, 'Budget')
        await settle()
        // It may be the only sound of somebody's other recording
        expect(stored.has('Scribe/Jour fixe.webm')).toBe(true)
    })
    it('that of another recording is left alone', async () => {
        guesses = [{ ...sound(8, 'Scribe/Jour fixe.webm', { mayRename: false, mayDelete: false }), modified: at(2026, 11, 29, 9, 47, 10) }]
        await make().rename(TEXT, 'Budget')
        await settle()
        expect([axios.post.mock.calls, stored.has('Scribe/Jour fixe.webm')]).toEqual([[], true])
    })
})

it.each([
    ['from Files is remembered as a file of the user', { fileId: 5, name: 'Interview.m4a', lastModified: 0 }, [[7, 5, 'import']]],
    ['from this device leaves nothing', new File(['x'], 'Interview.m4a'), []],
])('an import %s', async (name, source, expected) => {
    axios.post.mockResolvedValue({ data: { id: 1 } })
    axios.put.mockResolvedValue({})
    const files = { create: async () => TEXT, linkSound: vi.fn(async () => {}) }
    await useImport(files).importRecording({ source, hasHeadings: true, language: 'de', onProgress() {}, signal: undefined })
    expect(files.linkSound.mock.calls).toEqual(expected)
})
