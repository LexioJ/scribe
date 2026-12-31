import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ get: null }))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateOcsUrl: path => path }))

import { nameCall } from '../../src/talk/callName.js'
import { titleAlone, withoutDay } from '../../src/utils/purposes.js'

const ROOM = { token: 'abc', displayName: 'Scribe Talk-Test' }
const NOW = new Date(2026, 11, 25, 22, 55)
const at = (minutes) => NOW / 1000 + minutes * 60
const names = () => nameCall(ROOM, NOW)
const name = async () => (await names())[0]
let events

beforeEach(() => {
    document.documentElement.lang = 'de'
    events = []
    http.get = vi.fn(async () => ({ data: { ocs: { data: { events } } } }))
})

it('takes the name of the appointment that takes place in this conversation', async () => {
    events = [{ summary: 'Jour fixe IT', start: at(-20) }, { summary: 'Budgetrunde', start: at(24 * 60) }]
    expect(await name()).toBe('Jour fixe IT, 25. Dez. 2026')
    expect(http.get).toHaveBeenCalledWith('/apps/dav/api/v1/events/upcoming', { params: { location: '/call/abc' }, timeout: 3000 })
})

it.each([
    ['one that begins in a few minutes', [['Jour fixe IT', 9]], 'Jour fixe IT, 25. Dez. 2026'],
    ['the next one, if the one before is about to end', [['Vorher', -55], ['Jour fixe IT', 5]], 'Jour fixe IT, 25. Dez. 2026'],
    ['the conversation and the time, if it is still far away', [['Jour fixe IT', 11]], 'Scribe Talk-Test, 25. Dez. 2026, 22.55'],
    ['… or has no name', [[' ', -5], [null, -5]], 'Scribe Talk-Test, 25. Dez. 2026, 22.55'],
    ['… or there is none', [], 'Scribe Talk-Test, 25. Dez. 2026, 22.55'],
])('knows %s', async (description, list, expected) => {
    events = Object.fromEntries(list.map(([summary, minutes], i) => [i + 3, { summary, start: at(minutes) }])) // PHP may send an object
    expect(await name()).toBe(expected)
})

it('names both people if there are only two: both read the document', async () => {
    const two = { token: 'abc', type: 1, displayName: 'Jonas Wolf' } // as Talk tells it Anna
    expect(await nameCall(two, NOW, 'Anna Berger')).toEqual(['Anna Berger und Jonas Wolf, 25. Dez. 2026, 22.55'])
    expect(await nameCall({ ...ROOM, type: 2 }, NOW, 'Anna Berger')).toEqual(['Scribe Talk-Test, 25. Dez. 2026, 22.55'])
    expect(await nameCall(two, NOW)).toEqual(['Jonas Wolf, 25. Dez. 2026, 22.55'])
    document.documentElement.lang = 'en'
    expect((await nameCall(two, NOW, 'Anna Berger'))[0]).toBe('Anna Berger and Jonas Wolf, Dec 25, 2026, 10.55 PM')
    events = [{ summary: 'Mitarbeitergespräch', start: at(-20) }]
    expect((await nameCall(two, NOW, 'Anna Berger'))[0]).toBe('Mitarbeitergespräch, Dec 25, 2026')
})

it('has the time ready in case there was a call at this appointment already', async () => {
    events = [{ summary: 'Jour fixe IT', start: at(-20) }]
    expect(await names()).toEqual(['Jour fixe IT, 25. Dez. 2026', 'Jour fixe IT, 25. Dez. 2026, 22.55'])
    events = []
    expect(await names()).toEqual(['Scribe Talk-Test, 25. Dez. 2026, 22.55'])
})

it('does not need the calendar', async () => {
    http.get.mockRejectedValue(new Error('404'))
    expect(await name()).toBe('Scribe Talk-Test, 25. Dez. 2026, 22.55')
    document.documentElement.lang = 'en'
    expect(await name()).toBe('Scribe Talk-Test, Dec 25, 2026, 10.55 PM')
})

it.each([
    ['Jour fixe IT, 25. Dez. 2026', 'Jour fixe IT'],
    ['Jour fixe IT, 25. Dez. 2026 (2)', 'Jour fixe IT'],
    ['Scribe Talk-Test, 25. Dez. 2026, 22.55', 'Scribe Talk-Test'],
    ['Umbenannt', 'Umbenannt'],
    ['Jour fixe, 25. Dez. 2026 (vertraulich)', 'Jour fixe, 25. Dez. 2026 (vertraulich)'],
    ['Jour fixe, 25. Dez. 2026, 22.55 intern', 'Jour fixe, 25. Dez. 2026, 22.55 intern'],
    ['Jour fixe, 25. Dez. 2026, 9.05 (2)', 'Jour fixe'],
    ['Vorbereitung für 26. Dez. 2026', 'Vorbereitung für 26. Dez. 2026'],
    [', 25. Dez. 2026', ', 25. Dez. 2026'],
])('beside the day, "%s" is only "%s"', (title, expected) => {
    expect(withoutDay(title, NOW)).toBe(expected)
})

it('cuts long names, so that the file can be stored', async () => {
    events = [{ summary: 'Совещание '.repeat(30), start: at(0) }]
    const title = await name()
    expect(title).toMatch(/^Совещание Совещание .*, 25\. Dez\. 2026$/)
    expect(new TextEncoder().encode(title).length).toBeLessThan(180)
    events = []
    expect((await nameCall({ token: 'abc', displayName: '😀'.repeat(200) }, NOW))[0]).toMatch(/^(😀){37}, 25\. Dez\. 2026, 22\.55$/u)
})

describe('the title of minutes, where the day stands beside it', () => {
    it.each([
        ['de', 'Jour fixe Bürgerservice, 27. Dez. 2026, 5.14', '27.12.2026', 'Jour fixe Bürgerservice'],
        ['de', 'Besprechung, 3. Dez. 2026', '3.12.2026', 'Besprechung'],
        ['en', 'Budget, Dec 3, 2026, 8.30 AM', '12/3/2026', 'Budget'],
        // Given by hand
        ['de', 'Umzug Beratungsstelle', '27.12.2026', 'Umzug Beratungsstelle'],
        // Another day is a part of the name
        ['de', 'Nachlese, 24. Dez. 2026', '27.12.2026', 'Nachlese, 24. Dez. 2026'],
        // Nobody knows when it was
        ['de', 'Budget, 24. Dez. 2026', '', 'Budget, 24. Dez. 2026'],
        ['de', 'Budget, 24. Dez. 2026', 'gestern', 'Budget, 24. Dez. 2026'],
    ])('%s: %s, %s', (language, title, day, expected) => {
        document.documentElement.lang = language
        expect(titleAlone(title, day)).toBe(expected)
    })
})
