import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/axios', () => ({ default: vi.fn(async () => ({ data: '<d:multistatus xmlns:d="DAV:"/>' })) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({}) }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import axios from '@nextcloud/axios'

const root = path.resolve(import.meta.dirname, '../..')
const listFiles = (folder, pattern) => fs.readdirSync(path.join(root, folder), { recursive: true }).filter(name => pattern.test(name)).map(name => path.join(folder, name))

/**
 * Where Nextcloud lies, and in which folder its apps, is different everywhere: "/", "/nextcloud", "/custom_apps" in its Docker image.
 * Only generateUrl(), generateFilePath() and the like know it. A fixed address works on our own servers and nowhere else.
 */
describe('addresses in the sources', () => {
    const FIXED = /(['"`])(?:\$\{[^}]*\})?\/?(?:index\.php|remote\.php|ocs|apps|custom_apps)\/[^'"`\n]*\1/g
    const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '').replace(/(^|\s)\/\/.*$/gm, '')
    /** @returns {string[]} those that no function of Nextcloud completes */
    const listFixed = (text) => [...withoutComments(text).matchAll(FIXED)]
        .filter(({ index, input }) => !/generate(?:Ocs|Remote)?Url\(\s*$/.test(input.slice(0, index)))
        .map(([address]) => address)

    it('are found, and only the fixed ones', () => {
        expect(listFixed('new Worker(`${window.location.origin}/apps/scribe/js/a.mjs?v=1`)')).toHaveLength(1)
        expect(listFixed("const root = `/remote.php/dav/files/${id}`; get('/ocs/v2.php/x'); a = '/index.php/apps/scribe/api'; b = \"/custom_apps/x/\"")).toHaveLength(4)
        expect(listFixed("generateUrl('/apps/scribe/api/x'); generateOcsUrl(`/apps/spreed/${a}`) // '/apps/scribe/'\n/* '/remote.php/dav/' */ t('scribe', 'apps')")).toEqual([])
    })

    it.each([...listFiles('src', /\.(?:js|vue)$/), ...listFiles('lib', /\.php$/), ...listFiles('templates', /\.php$/)])('%s has none', (file) => {
        expect(listFixed(fs.readFileSync(path.join(root, file), 'utf8'))).toEqual([])
    })
})

describe.each([
    ['at the top', '', '/apps'],
    ['apps in another folder, as in the Docker image', '', '/custom_apps'],
    ['in a subfolder', '/cloud', '/cloud/apps'],
    ['both', '/cloud', '/cloud/custom_apps'],
])('Nextcloud %s', (_, webroot, apps) => {
    beforeEach(() => {
        vi.resetModules()
        vi.stubGlobal('_oc_webroot', webroot)
        vi.stubGlobal('_oc_appswebroots', { scribe: `${apps}/scribe` })
    })
    afterEach(() => vi.unstubAllGlobals())

    it('Whisper is loaded from where Scribe lies, and gets the address of the model', async () => {
        const started = []
        vi.stubGlobal('Worker', class {
            constructor(address) { started.push({ address: new URL(address, location.origin).pathname, own: this }) }
            addEventListener(type, listen) { if (type === 'message') { this.listen = listen; setTimeout(() => listen({ data: { type: 'ready' } })) } }
            removeEventListener() {}
            terminate() {}
            postMessage({ type, data }) {
                if (type !== 'init') return
                started[0].model = data.modelServeUrl
                setTimeout(() => this.listen({ data: { type: 'initialized', data: {} } }))
            }
        })
        const { useClientSideTranscription } = await import('../../src/composables/useClientSideTranscription.js')
        const engine = useClientSideTranscription()
        await engine.connect({ language: 'de' })
        expect(started[0].address).toBe(`${apps}/scribe/js/scribe-transcription.worker.mjs`)
        expect(new URL(started[0].model, location.origin).pathname).toBe(`${webroot}/index.php/apps/scribe/api/models/serve`)
        engine.disconnect()
    })

    it('so are both workers of the better recognition', async () => {
        const started = []
        vi.stubGlobal('Worker', class {
            constructor(address) { started.push(new URL(address, location.origin).pathname) }
            postMessage() {}
            terminate() {}
        })
        const { createBetterRecognizer, createWhisperRecognizer } = await import('../../src/utils/recognizers.js')
        for (const own of [createBetterRecognizer('de', {}), createWhisperRecognizer('de')]) {
            own.load().catch(() => {})
            own.dispose()
        }
        expect(started).toEqual(['better', 'transcription'].map(name => `${apps}/scribe/js/scribe-${name}.worker.mjs`))
    })

    it('the transcripts are looked for in its files', async () => {
        const { useTranscriptFiles } = await import('../../src/composables/useTranscriptFiles.js')
        axios.mockClear()
        await useTranscriptFiles({ userId: 'anna@example.org', folder: 'Scribe' }).load()
        expect(axios.mock.calls[0][0].url).toBe(`${location.origin}${webroot}/remote.php/dav/files/anna%40example.org/Scribe`)
    })
})
