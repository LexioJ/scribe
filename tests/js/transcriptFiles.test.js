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

    it('finds a recording again whose answer was lost, and never takes that of somebody else for it', async () => {
        axios.mockImplementation(({ method }) => method === 'MKCOL' ? refuse(405) : Promise.resolve(listing(entry(`${base}/x.webm`, 9, 'Wed, 23 Dec 2026 10:00:00 GMT'))))
        axios.put.mockReset().mockImplementation(path => path.endsWith('Diktat.webm') ? refuse(412) : Promise.resolve({}))
        const sound = new Blob(['12345'])
        for (const [size, isUnique, expected] of [['5', true, 'Diktat.webm'], ['6', true, 'Diktat (2).webm'], ['5', false, 'Diktat (2).webm']]) {
            axios.head = vi.fn(async () => ({ headers: { 'content-length': size } }))
            expect((await make().createAudio('Diktat', sound, () => {}, { isUnique })).name).toBe(expected)
        }
    })

    it('a second import with the same name gets a transcript of its own, also if the first one has no text yet', async () => {
        const header = '# Aufnahme\n\n*Scribe - 5.11.2026*'
        axios.get.mockResolvedValue({ data: { path: 'Scribe/Aufnahme.md', etag: 'a', content: header } })
        axios.put.mockImplementation(async (url) => url.endsWith('/Aufnahme.md') ? refuse(412) : {})
        axios.mockResolvedValue(listing(entry(`${base}/Aufnahme.md`, 3, 'Thu, 05 Nov 2026 10:00:00 GMT')))
        expect((await make().create('Aufnahme', header)).path).toBe('Scribe/Aufnahme (2).md')
    })

    describe('an import whose answer got lost', () => {
        const HEADER = '# Sitzung\n\n*Scribe - 31.12.2026*'
        const lost = () => Promise.reject(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }))
        const names = () => axios.put.mock.calls.map(([address]) => decodeURIComponent(address.split('/').at(-1)))
        const stands = (content, fileId = 7) => {
            axios.mockImplementation(({ method }) => method === 'MKCOL' ? refuse(405) : Promise.resolve(listing(entry(`${base}/Sitzung.md`, fileId, 'Thu, 31 Dec 2026 10:00:00 GMT'))))
            axios.get.mockResolvedValue({ data: { path: 'Scribe/Sitzung.md', etag: 'a', content } })
        }

        it('the transcript is there: the import goes on with it', async () => {
            stands(HEADER)
            axios.put.mockReset().mockImplementation(lost)
            expect(await make().create('Sitzung', HEADER)).toMatchObject({ fileId: 7, title: 'Sitzung', path: 'Scribe/Sitzung.md' })
        })
        it('nobody can look right then: the next try uses it, and only that one', async () => {
            stands(HEADER)
            axios.get.mockImplementationOnce(lost)
            axios.put.mockReset().mockImplementationOnce(lost).mockImplementation(async address => address.endsWith('/Sitzung.md') ? refuse(412) : {})
            const store = make()
            await expect(store.create('Sitzung', HEADER)).rejects.toThrow('Network Error')
            expect(await store.create('Sitzung', HEADER)).toMatchObject({ fileId: 7, title: 'Sitzung' })
            expect(names()).toEqual(['Sitzung.md'])
            expect((await store.create('Sitzung', HEADER)).title).toBe('Sitzung (2)')
        })
        it('somebody has written into it meanwhile, or it was there before: it is left alone', async () => {
            for (const wasThere of [false, true]) {
                stands(wasThere ? HEADER : 'Von Hand')
                axios.put.mockReset().mockImplementationOnce(lost).mockImplementation(async address => address.endsWith('/Sitzung.md') ? refuse(412) : {})
                const store = make()
                if (wasThere) await store.load()
                await expect(store.create('Sitzung', HEADER)).rejects.toThrow('Network Error')
                expect((await store.create('Sitzung', HEADER)).title).toBe('Sitzung (2)')
            }
        })
        it('whoever cancels gets no file', async () => {
            stands(HEADER)
            axios.put.mockReset().mockRejectedValue(Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' }))
            await expect(make().create('Sitzung', HEADER)).rejects.toThrow('canceled')
        })
    })

    describe('a recording has begun with an empty file, and the answer about that got lost', () => {
        const at = (content) => {
            axios.mockResolvedValue(listing(entry(`${base}/Diktat.md`, 7, 'Thu, 31 Dec 2026 10:00:00 GMT')))
            axios.get.mockResolvedValue({ data: { path: 'Scribe/Diktat.md', etag: 'a', content } })
        }
        const written = () => axios.put.mock.calls.map(([address, , { headers }]) => [decodeURIComponent(address.split('/').at(-1)), Object.keys(headers).find(name => name.startsWith('If-'))])

        it('at the end the text goes into that one, and no second one stands beside it', async () => {
            at('')
            axios.put.mockReset().mockImplementation(async (address, body, { headers }) => headers['If-None-Match'] ? refuse(412) : {})
            expect(await make().keep({ title: 'Diktat' }, 'Eins. Zwei.')).toMatchObject({ fileId: 7, title: 'Diktat' })
            expect(written()).toEqual([['Diktat.md', 'If-None-Match'], ['Diktat.md', 'If-Match']])
        })
        it('it belongs to another recording that is running right now: Text keeps it locked, and ours gets its own', async () => {
            at('')
            axios.put.mockReset().mockImplementation(async (address, body, { headers }) => headers['If-Match'] ? refuse(423) : address.endsWith('/Diktat.md') ? refuse(412) : {})
            expect((await make().keep({ title: 'Diktat' }, 'Eins. Zwei.')).title).toBe('Diktat (2)')
        })
        it('the answer about the text gets lost as well: no second file, and the next try finds the text', async () => {
            for (const status of [502, 504]) {
                at('')
                axios.put.mockReset().mockImplementation(async (address, body, { headers }) => refuse(headers['If-Match'] ? status : 412))
                const store = make()
                await expect(store.keep({ title: 'Diktat' }, 'Eins. Zwei.')).rejects.toMatchObject({ response: { status } })
                at('Eins. Zwei.')
                expect((await store.keep({ title: 'Diktat' }, 'Eins. Zwei.')).title).toBe('Diktat')
                expect(new Set(written().map(([name]) => name))).toEqual(new Set(['Diktat.md']))
            }
        })
        it('something stands in it: it belongs to somebody', async () => {
            at('Von Hand')
            axios.put.mockReset().mockImplementation(async address => address.endsWith('/Diktat.md') ? refuse(412) : {})
            expect((await make().keep({ title: 'Diktat' }, 'Eins. Zwei.')).title).toBe('Diktat (2)')
            expect(written().every(([, condition]) => condition === 'If-None-Match')).toBe(true)
        })
        it('a new recording never takes it: it may belong to one that has just begun', async () => {
            at('')
            axios.put.mockReset().mockImplementation(async address => address.endsWith('/Diktat.md') ? refuse(412) : {})
            expect((await make().create('Diktat')).title).toBe('Diktat (2)')
        })
    })

    describe('the name is taken, and nobody answers whether that file is ours: no second one, the next try looks again', () => {
        const nobody = () => Promise.reject(Object.assign(new Error('Nobody behind the proxy (502)'), { code: 'ERR_NETWORK', request: {} }))
        const names = () => [...new Set(axios.put.mock.calls.map(([address]) => decodeURIComponent(address.split('/').at(-1))))]
        const isThere = (content) => axios.get.mockResolvedValue({ data: { path: 'Scribe/Diktat.md', etag: 'a', content } })
        beforeEach(() => {
            axios.mockResolvedValue(listing(entry(`${base}/Diktat.md`, 7, 'Thu, 31 Dec 2026 10:00:00 GMT')))
            axios.put.mockImplementation(async address => /\/Diktat\.(md|webm)$/.test(address) ? refuse(412) : {})
            axios.get.mockImplementation(nobody)
        })
        it('a text', async () => {
            const store = make()
            await expect(store.keep({ title: 'Diktat' }, 'Eins.')).rejects.toMatchObject({ code: 'ERR_NETWORK' })
            isThere('Eins.')
            expect((await store.keep({ title: 'Diktat' }, 'Eins.')).title).toBe('Diktat')
            expect(names()).toEqual(['Diktat.md'])
        })
        it('a recording', async () => {
            const store = make()
            axios.head = vi.fn(nobody)
            const send = () => store.createAudio('Diktat', new Blob(['12345']), () => {}, { isUnique: true })
            await expect(send()).rejects.toMatchObject({ code: 'ERR_NETWORK' })
            axios.head = vi.fn(async () => ({ headers: { 'content-length': '5' } }))
            expect((await send()).title).toBe('Diktat')
            expect(names()).toEqual(['Diktat.webm'])
        })
        it('an import', async () => {
            const store = make()
            axios.put.mockImplementationOnce(nobody)
            for (let i = 0; i < 2; i++) await expect(store.create('Diktat', 'Kopf')).rejects.toMatchObject({ code: 'ERR_NETWORK' })
            isThere('Kopf')
            expect((await store.create('Diktat', 'Kopf')).title).toBe('Diktat')
            expect(names()).toEqual(['Diktat.md'])
        })
        it('the server refuses the look: it belongs to somebody else, and ours gets its own name', async () => {
            axios.get.mockImplementation(() => refuse(403))
            expect((await make().keep({ title: 'Diktat' }, 'Eins.')).title).toBe('Diktat (2)')
        })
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
        it('somebody opens it on this page meanwhile: neither this file nor a second one is written', async () => {
            const guard = () => { throw new Error('open') }
            axios.get.mockResolvedValue({ data: { path: 'Scribe/Alt.md', etag: 'a', content: '' } })
            axios.put.mockReset()
            const keep = guard => settle(make().keep({ ...ALT, title: 'Alt' }, 'Text', undefined, undefined, guard))
            expect((await keep(guard)).message).toBe('open')
            expect(axios.put).not.toHaveBeenCalled()
            // … or while it waits for the lock
            axios.put.mockImplementation(() => lock('Scribe/Alt.md'))
            let looks = 0
            expect((await keep(() => { if (looks++) guard() })).message).toBe('open')
            expect(axios.put.mock.calls.every(([address]) => address.endsWith('/Alt.md'))).toBe(true)
        })
    })

    it.each([[true, 3], [false, 1]])('shares a transcript in a conversation (can edit: %s)', async (canEdit, permissions) => {
        axios.post.mockResolvedValue({})
        await make().share({ path: 'Scribe/Budget.md' }, { token: 'abc', canEdit, message: 'Scribe schreibt mit.' })
        expect(axios.post).toHaveBeenCalledWith('/ocs/v2.php/apps/files_sharing/api/v1/shares', {
            path: '/Scribe/Budget.md', shareType: 10, shareWith: 'abc', permissions, talkMetaData: '{"caption":"Scribe schreibt mit."}',
        })
    })

    it('knows whether anybody else has a share of it. Without an answer nothing is claimed', async () => {
        const store = make()
        for (const [shares, has] of [[[{ share_type: 0 }], true], [[], false]]) {
            axios.get.mockResolvedValueOnce({ data: { ocs: { data: shares } } })
            expect(await store.hasShares({ path: 'Scribe/Budget.md' })).toBe(has)
        }
        axios.get.mockRejectedValueOnce(new Error('403'))
        expect(await store.hasShares({ path: 'Scribe/Budget.md' })).toBe(false)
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
