import { describe, it, expect, vi, beforeEach } from 'vitest'

const axios = vi.hoisted(() => Object.assign(vi.fn(), { put: vi.fn(), post: vi.fn(), get: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/router', () => ({ generateUrl: (path, vars) => path.replace('{fileId}', vars.fileId), generateOcsUrl: (path) => `/ocs/v2.php${path}` }))

import { useTranscriptFiles, toFileName } from '../../src/composables/useTranscriptFiles.js'

const entry = (href, id, date, folder = false) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>
    <oc:fileid>${id}</oc:fileid><d:getlastmodified>${date}</d:getlastmodified>
    <d:resourcetype>${folder ? '<d:collection/>' : ''}</d:resourcetype></d:prop></d:propstat></d:response>`
const listing = (...entries) => ({
    data: `<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">${entries.join('')}</d:multistatus>`,
})
const refuse = (status) => Promise.reject(Object.assign(new Error(String(status)), { response: { status } }))
const base = '/remote.php/dav/files/anna/Scribe'
const ALT = { path: 'Scribe/Alt.md', fileId: 2 }
const make = () => useTranscriptFiles({ userId: 'anna', folder: '/Scribe' })

beforeEach(() => {
    axios.mockReset()
    axios.put.mockReset()
    axios.post.mockReset()
})

describe('useTranscriptFiles', () => {
    it('lists only Markdown files, newest first', async () => {
        axios.mockResolvedValue(listing(
            entry(`${base}/`, 1, 'Mon, 21 Dec 2026 10:00:00 GMT', true),
            entry(`${base}/Alt.md`, 2, 'Mon, 21 Dec 2026 10:00:00 GMT'),
            entry(`${base}/Ton.webm`, 3, 'Wed, 23 Dec 2026 10:00:00 GMT'),
            entry(`${base}/B%C3%BCro%20Q4.md`, 4, 'Tue, 22 Dec 2026 10:00:00 GMT'),
        ))
        const store = make()
        await store.load()
        expect(store.files.value.map(f => [f.title, f.fileId, f.path])).toEqual([
            ['Büro Q4', 4, 'Scribe/Büro Q4.md'],
            ['Alt', 2, 'Scribe/Alt.md'],
        ])
    })

    it('shows an empty list when the folder does not exist yet', async () => {
        axios.mockImplementation(() => refuse(404))
        const store = make()
        await store.load()
        expect(store.files.value).toEqual([])
    })

    it('never overwrites an existing transcript', async () => {
        axios.mockImplementation(({ method }) => method === 'MKCOL'
            ? refuse(405)
            : Promise.resolve(listing(entry(`${base}/x.md`, 9, 'Wed, 23 Dec 2026 10:00:00 GMT'))))
        axios.put.mockImplementationOnce(() => refuse(412)).mockResolvedValueOnce({})
        const file = await make().create('Budget: Q4/2026')
        expect(file).toMatchObject({ name: 'Budget- Q4-2026 (2).md', fileId: 9 })
        expect(axios.put.mock.calls[0][2].headers['If-None-Match']).toBe('*')
    })

    it('tries other names before it counts', async () => {
        axios.mockImplementation(({ method }) => method === 'MKCOL'
            ? refuse(405)
            : Promise.resolve(listing(entry(`${base}/x.md`, 9, 'Wed, 23 Dec 2026 10:00:00 GMT'))))
        axios.put.mockImplementation(() => refuse(412))
        for (let i = 0; i < 3; i++) axios.put.mockImplementationOnce(() => refuse(412))
        axios.put.mockResolvedValueOnce({})
        const file = await make().create(['Jour fixe', 'Jour fixe, 10.00'])
        expect(axios.put.mock.calls.map(([url]) => decodeURIComponent(url.split('/').at(-1)))).toEqual(['Jour fixe.md', 'Jour fixe, 10.00.md', 'Jour fixe, 10.00 (2).md', 'Jour fixe, 10.00 (3).md'])
        expect(file.title).toBe('Jour fixe, 10.00 (3)')
    })

    it.each([[true, 3], [false, 1]])('shares a transcript in a conversation (can edit: %s)', async (canEdit, permissions) => {
        axios.post.mockResolvedValue({})
        await make().share({ path: 'Scribe/Budget.md' }, { token: 'abc', canEdit, message: 'Scribe schreibt mit.' })
        expect(axios.post).toHaveBeenCalledWith('/ocs/v2.php/apps/files_sharing/api/v1/shares', {
            path: '/Scribe/Budget.md', shareType: 10, shareWith: 'abc', permissions, talkMetaData: '{"caption":"Scribe schreibt mit."}',
        })
    })

    it('knows whether a transcript is still shared in a conversation', async () => {
        axios.get.mockResolvedValue({ data: { ocs: { data: [{ share_type: 0, share_with: 'abc' }, { share_type: 10, share_with: 'abc' }] } } })
        const store = make()
        expect(await store.isShared({ path: 'Scribe/Budget.md' }, 'abc')).toBe(true)
        expect(axios.get).toHaveBeenCalledWith('/ocs/v2.php/apps/files_sharing/api/v1/shares', { params: { path: '/Scribe/Budget.md' } })
        expect(await store.isShared({ path: 'Scribe/Budget.md' }, 'xyz')).toBe(false)
    })

    it('renames without replacing another file', async () => {
        axios.mockResolvedValue({})
        const result = await make().rename(ALT, 'Neu')
        expect(result.path).toBe('Scribe/Neu.md')
        expect(axios.mock.calls[0][0]).toMatchObject({ method: 'MOVE', headers: { Overwrite: 'F' } })
    })

    it('waits until a closed editor has released the file', async () => {
        axios.mockImplementationOnce(() => refuse(423)).mockResolvedValueOnce({})
        const result = await make().rename(ALT, 'Neu')
        expect(result.path).toBe('Scribe/Neu.md')
    })

    it('releases a lock left behind by a crashed tab', async () => {
        vi.useFakeTimers()
        let isLocked = true
        axios.mockImplementation(() => isLocked ? refuse(423) : Promise.resolve({}))
        axios.post.mockImplementation(async () => { isLocked = false })
        const renamed = make().rename(ALT, 'Neu')
        await vi.advanceTimersByTimeAsync(3000)
        expect((await renamed).path).toBe('Scribe/Neu.md')
        expect(axios.post.mock.calls).toEqual([['/apps/scribe/api/transcripts/2/release']])
        vi.useRealTimers()
    })

    it('takes another name if the wanted one belongs to an open transcript', async () => {
        const answer = '<d:error xmlns:d="DAV:"><d:lock-token-submitted><d:href>files/anna/Scribe/Neu &amp; gut.md</d:href></d:lock-token-submitted></d:error>'
        axios.mockImplementationOnce(() => Promise.reject(Object.assign(new Error('423'), { response: { status: 423, data: answer } })))
            .mockResolvedValueOnce({})
        const result = await make().rename(ALT, 'Neu & gut')
        expect(result.path).toBe('Scribe/Neu & gut (2).md')
        expect(axios.post).not.toHaveBeenCalled()
    })

    it('does nothing when the title stays the same', async () => {
        await make().rename(ALT, 'Alt')
        expect(axios).not.toHaveBeenCalled()
    })

    it('builds safe file names', () => {
        expect(toFileName('../a/b')).toBe('-a-b')
        expect(toFileName('  Titel. ')).toBe('Titel')
        // Nextcloud counts bytes, and refuses more than 250 of them
        expect(new TextEncoder().encode(toFileName('Ж'.repeat(200))).length).toBe(230)
        expect(toFileName('a'.repeat(300))).toHaveLength(180)
    })
})
