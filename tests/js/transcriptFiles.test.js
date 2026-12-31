import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'

const axios = vi.hoisted(() => Object.assign(vi.fn(), { put: vi.fn(), post: vi.fn(), get: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, vars) => path.replace('{fileId}', vars.fileId), generateOcsUrl: (path) => `/ocs/v2.php${path}` }))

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
    axios.get.mockReset()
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

    it('a second import with the same name gets a transcript of its own, also if the first one has no text yet', async () => {
        const header = '# Aufnahme\n\n*Scribe - 5.11.2026*'
        axios.get.mockResolvedValue({ data: { path: 'Scribe/Aufnahme.md', etag: 'a', content: header } })
        axios.put.mockImplementation(async (url) => url.endsWith('/Aufnahme.md') ? refuse(412) : {})
        axios.mockResolvedValue(listing(entry(`${base}/Aufnahme.md`, 3, 'Thu, 05 Nov 2026 10:00:00 GMT')))
        expect((await make().create('Aufnahme', header)).path).toBe('Scribe/Aufnahme (2).md')
    })

    it('asks for the same name only once, although the full quarter of an hour is the exact minute as well', async () => {
        axios.mockResolvedValue(listing(entry(`${base}/x.md`, 9, 'Wed, 23 Dec 2026 10:00:00 GMT')))
        axios.put.mockImplementationOnce(() => refuse(412)).mockResolvedValueOnce({})
        expect((await make().create(['Besprechung, 9.00', 'Besprechung, 9.00'])).title).toBe('Besprechung, 9.00 (2)')
        expect(axios.put).toHaveBeenCalledTimes(2)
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

    describe('a refusal with 412 says which condition has failed', () => {
        const answer = (header, message = '') => Promise.reject(Object.assign(new Error('412'), { response: { status: 412, data: `<?xml version="1.0"?><d:error xmlns:d="DAV:" xmlns:s="http://sabredav.org/ns"><s:exception>Sabre\\DAV\\Exception\\PreconditionFailed</s:exception><s:message>${message}</s:message><s:header>${header}</s:header></d:error>` } }))
        const lock = path => answer('If', `Failed to find a valid token/etag combination for files/anna/${path}`)
        const moves = () => axios.mock.calls.filter(([{ method }]) => method === 'MOVE').map(([{ headers }]) => decodeURIComponent(headers.Destination.split('/').at(-1)))
        beforeEach(() => vi.useFakeTimers())
        afterEach(() => vi.useRealTimers())
        const settle = async (promise) => { const result = promise.catch(err => err); await vi.runAllTimersAsync(); return result }

        it('the file is still locked: waits, and it gets its own name', async () => {
            axios.mockResolvedValue({}).mockImplementationOnce(() => lock('Scribe/Alt.md')).mockImplementationOnce(() => lock('Scribe/Alt.md'))
            expect(await settle(make().rename(ALT, 'Neu'))).toMatchObject({ title: 'Neu', path: 'Scribe/Neu.md' })
            expect(moves()).toEqual(['Neu.md', 'Neu.md', 'Neu.md'])
        })
        it('it stays locked: an error, and no other name', async () => {
            axios.mockImplementation(() => lock('Scribe/Alt.md'))
            axios.post.mockResolvedValue({})
            expect(await settle(make().rename(ALT, 'Neu'))).toBeInstanceOf(Error)
            expect(new Set(moves())).toEqual(new Set(['Neu.md']))
            expect(axios.post).toHaveBeenCalledWith(expect.stringContaining('/2/release'))
        })
        it.each([['the name is taken', () => answer('Overwrite')], ['and that file is open', () => lock('Scribe/Neu.md')]])('%s: another name, at once', async (name, refusal) => {
            axios.mockResolvedValue({}).mockImplementationOnce(refusal)
            expect(await settle(make().rename(ALT, 'Neu'))).toMatchObject({ path: 'Scribe/Neu (2).md' })
            expect(moves()).toEqual(['Neu.md', 'Neu (2).md'])
        })
        const fault = exception => Promise.reject(Object.assign(new Error('500'), { response: { status: 500, data: `<?xml version="1.0"?><d:error xmlns:d="DAV:" xmlns:s="http://sabredav.org/ns"><s:exception>${exception}</s:exception><s:message>"files/anna/Scribe/Alt.md" is locked</s:message></d:error>` } }))
        it.each(['OCP\\Lock\\LockedException', 'OCP\\Lock\\ManuallyLockedException'])('Text is storing it right now, and Nextcloud answers 500 (%s): waits', async (exception) => {
            axios.mockResolvedValue({}).mockImplementationOnce(() => fault(exception)).mockImplementationOnce(() => fault(exception))
            expect(await settle(make().rename(ALT, 'Neu'))).toMatchObject({ path: 'Scribe/Neu.md' })
            expect(moves()).toEqual(['Neu.md', 'Neu.md', 'Neu.md'])
        })
        it.each([['Scribe/Alt.md', false], ['Scribe/Neu.md', true]])('another fault with 500 is not tried again. The file is at %s then, so it has worked: %s', async (path, hasWorked) => {
            axios.mockImplementation(() => fault('OCP\\Files\\NotPermittedException'))
            axios.get.mockResolvedValue({ data: { path, etag: 'a', content: '' } })
            const result = await settle(make().rename(ALT, 'Neu'))
            expect(hasWorked ? result.path : result).toEqual(hasWorked ? 'Scribe/Neu.md' : expect.any(Error))
            expect(moves()).toEqual(['Neu.md'])
        })
        it('writing into the empty file: waits for the lock, and looks again if somebody has written', async () => {
            const look = (content, etag) => ({ data: { path: 'Scribe/Alt.md', etag, content } })
            axios.get.mockResolvedValue(look('', 'a'))
            axios.put.mockReset().mockResolvedValue({}).mockImplementationOnce(() => lock('Scribe/Alt.md'))
            expect(await settle(make().keep({ ...ALT, title: 'Alt' }, 'Text'))).toMatchObject({ fileId: 2, path: 'Scribe/Alt.md' })
            expect([axios.put.mock.calls.length, axios.get.mock.calls.length]).toEqual([2, 1])

            axios.get.mockReset().mockResolvedValueOnce(look('', 'a')).mockResolvedValueOnce(look('Text', 'b'))
            axios.put.mockReset().mockImplementation(() => answer('If-Match'))
            expect(await settle(make().keep({ ...ALT, title: 'Alt' }, 'Text'))).toMatchObject({ fileId: 2 })
            expect(axios.put).toHaveBeenCalledTimes(1)
        })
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

    it('a deleted transcript leaves the list, also if that still has its old name', async () => {
        axios.mockResolvedValue({})
        const store = make()
        store.files.value = [{ ...ALT }, { fileId: 9, path: 'Scribe/Anderes.md' }]
        await store.remove({ ...ALT, path: 'Scribe/Neu.md' })
        expect(store.files.value.map(({ fileId }) => fileId)).toEqual([9])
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
