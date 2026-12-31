import { describe, it, expect, vi, beforeEach } from 'vitest'

const axios = vi.hoisted(() => ({ post: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key]) }))

import { readMoment, transcriptHeader, useImport } from '../../src/composables/useImport.js'

const base = '/apps/scribe/api/recordings'
let files
const run = (options) => useImport(files).importRecording({
    hasHeadings: true, language: 'de', onProgress: vi.fn(), signal: new AbortController().signal, ...options,
})

beforeEach(() => {
    Object.values(axios).forEach(mock => mock.mockReset().mockResolvedValue({ data: { id: 5 } }))
    files = { create: vi.fn(async () => ({ fileId: 9, path: 'Scribe/x.md' })), remove: vi.fn(async () => {}) }
})

describe('when a recording was made', () => {
    const changed = new Date(2026, 5, 1, 18, 0)
    const read = name => readMoment({ name, lastModified: changed.getTime() })

    it.each(['Video call_20260113_1415.webm', 'Aufnahme 2026-01-13 um 14.15.30.m4a', '2026-01-13T14:15.mp3', '20260113-141530.wav'])('takes date and time from "%s"', (name) => {
        expect(read(name)).toBe(new Date(2026, 0, 13, 14, 15).toLocaleString())
    })
    it('knows the time zone of Zoom', () => {
        expect(read('GMT20260113-131500_Recording.mp4')).toBe(new Date(Date.UTC(2026, 0, 13, 13, 15)).toLocaleString())
    })
    it('never invents a time', () => {
        expect(read('Sitzung 2026-01-13.mp3')).toBe(new Date(2026, 0, 13).toLocaleDateString())
        for (const name of ['Ton.mp3', 'Akte 20261399_1415.mp3', 'Nr 120260113_1415.mp3']) expect(read(name)).toBe(changed.toLocaleDateString())
    })
})

describe('recordings made elsewhere', () => {
    it('sends a file from this device in pieces', async () => {
        const source = new File([new Uint8Array(8_000_000)], 'Call_mit Anna.mp4', { lastModified: 0 })
        const onProgress = vi.fn()
        await run({ source, onProgress })
        expect(axios.put.mock.calls.map(([url, part]) => [url, part.size])).toEqual([
            [`${base}/5/chunks/0`, 3_500_000], [`${base}/5/chunks/1`, 3_500_000], [`${base}/5/chunks/2`, 1_000_000],
        ])
        expect(onProgress).toHaveBeenLastCalledWith(100)
        expect(axios.post).toHaveBeenLastCalledWith(`${base}/5/finish`, expect.objectContaining({ fileId: 9, chunks: 3, source: 'Call_mit Anna.mp4' }), expect.anything())
        expect(files.create.mock.calls[0][0]).toBe('Call_mit Anna')
        expect(files.create.mock.calls[0][1]).toContain('# Call\\_mit Anna\n\n*Scribe - ')
    })

    it('lets the server copy a file that is already there', async () => {
        await run({ source: { fileId: 77, name: 'Ton.mp3', lastModified: 0 } })
        expect(axios.put).not.toHaveBeenCalled()
        expect(axios.post.mock.calls[1].slice(0, 2)).toEqual([`${base}/5/copy`, { fileId: 77 }])
    })

    it('leaves nothing behind after a problem', async () => {
        axios.post.mockImplementation(async (url) => {
            if (url.endsWith('/finish')) throw new Error('500')
            return { data: { id: 5 } }
        })
        await expect(run({ source: { fileId: 77, name: 'Ton.mp3', lastModified: 0 } })).rejects.toThrow('500')
        expect(axios.delete).toHaveBeenCalledWith(`${base}/5`)
        expect(files.remove).toHaveBeenCalledOnce()
    })

    it('writes a header the server recognizes', () => {
        expect(transcriptHeader('A', new Date())).toMatch(/^# A\n\n\*Scribe - .+\*\n\n---\n\n$/)
    })
})
