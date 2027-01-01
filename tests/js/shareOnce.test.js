import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ get: null, post: null, delete: null }))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'eva' }) }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => null }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('@nextcloud/router', () => ({ generateOcsUrl: path => `/ocs${path}` }))
import { shareWithConversation } from '../../src/utils/shareWithConversation.js'
import { removeShare, shareForReading } from '../../src/utils/shares.js'

const lost = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
const refused = status => Object.assign(new Error(String(status)), { response: { status } })
let shares, told, net
beforeEach(() => {
    [shares, told, net] = [[], 0, { post: 'answers', get: 'answers' }]
    http.get = vi.fn(async (url, { params }) => {
        if (net.get !== 'answers') throw lost()
        return { data: { ocs: { data: shares.filter(share => `/${share.path}` === params.path) } } }
    })
    // As in Nextcloud 34.0.7 and 35.0.4, and Talk 25.0.10 (read in their source): the message about it goes out before a second share is refused, and people get a second notification
    http.post = vi.fn(async (url, { path, shareType, shareWith, permissions }) => {
        if (net.post === 'never arrives') throw lost()
        if (net.post === 'forbids') throw refused(403)
        const before = shares.find(share => `/${share.path}` === path && share.share_type === shareType && share.share_with === shareWith)
        told++
        if (before && shareType === 10) throw refused(403)
        const share = before ?? { id: String(shares.length + 1), path: path.slice(1), share_type: shareType, share_with: shareWith, share_with_displayname: shareWith, permissions }
        if (!before) shares.push(share)
        if (net.post === 'loses its answer') throw lost()
        return { data: { ocs: { data: share } } }
    })
})
/** The same button for a conversation and for a person */
const ways = {
    conversation: path => shareWithConversation(path, { token: 'abc', message: 'Hallo' }),
    person: path => shareForReading(path, { userId: 'ben', groupId: null }),
    group: path => shareForReading(path, { userId: null, groupId: 'all' }),
}

describe.each(Object.keys(ways))('a share with a %s', (way) => {
    const share = path => ways[way](`Scribe/${way}-${path}.md`)

    it('has worked, and only the answer got lost: it is told as such', async () => {
        net.post = 'loses its answer'
        await share('a')
        expect([shares.length, told]).toEqual([1, 1])
    })
    it('nobody can look right then: the next try finds it, and nobody is told twice', async () => {
        Object.assign(net, { post: 'loses its answer', get: 'loses its answer' })
        await expect(share('b')).rejects.toThrow('Network Error')
        Object.assign(net, { post: 'answers', get: 'answers' })
        await share('b')
        expect([shares.length, told]).toEqual([1, 1])
    })
    it('still nobody can look: nothing is sent, because nobody knows', async () => {
        Object.assign(net, { post: 'loses its answer', get: 'loses its answer' })
        await expect(share('c')).rejects.toThrow()
        net.post = 'answers'
        await expect(share('c')).rejects.toThrow()
        expect(told).toBe(1)
    })
    it('it has not arrived: the next try makes it', async () => {
        net.post = 'never arrives'
        await expect(share('d')).rejects.toThrow()
        net.post = 'answers'
        await share('d')
        expect([shares.length, told]).toEqual([1, 1])
    })
    it.each([500, 524])('an error that does not say whether it was done (%i) counts like none', async (status) => {
        const { post } = http
        http.post = vi.fn(async (...all) => { await post(...all); throw refused(status) })
        await share(`f${status}`)
        expect(told).toBe(1)
    })
    it('what the server forbids has failed', async () => {
        net.post = 'forbids'
        await expect(share('e')).rejects.toThrow('403')
        expect(shares).toEqual([])
    })
})

it('the file stands in the conversation already: that is no failure', async () => {
    shares.push({ path: 'Scribe/x.md', share_type: 10, share_with: 'abc' })
    await shareWithConversation('Scribe/x.md', { token: 'abc', message: 'Hallo' })
    shares.push({ path: 'Scribe/y.md', share_type: 10, share_with: 'another' })
    net.post = 'forbids'
    await expect(shareWithConversation('Scribe/y.md', { token: 'abc', message: 'Hallo' })).rejects.toThrow('403')
})

it('a share that is gone already has been taken back', async () => {
    http.delete = vi.fn(async () => { throw refused(404) })
    await removeShare({ id: '3' })
    http.delete = vi.fn(async () => { throw refused(403) })
    await expect(removeShare({ id: '3' })).rejects.toThrow('403')
})
