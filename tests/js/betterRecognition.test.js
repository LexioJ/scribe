import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'

const env = vi.hoisted(() => ({}))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({ platformName: 'Our Cloud' }) }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return { NcButton: { render() { return h('button', this.$slots.default?.()) } }, NcProgressBar: { props: ['value'], render() { return h('progress', { 'data-value': this.value }) } } }
})
vi.mock('../../src/utils/betterTrial.js', () => ({ mayWork: async () => env.mayWork, isWorthTrying: async () => env.isWorthIt, tryRecognizer: vi.fn(async () => env.result) }))
vi.mock('../../src/utils/betterChoice.js', async (original) => ({ ...await original(), readChoice: async () => env.choice, storeChoice: vi.fn(async (choice) => { env.choice = choice }) }))
vi.mock('../../src/utils/modelCache.js', () => ({
    canCacheModels: () => true,
    isModelCached: async ({ id }) => env.cached.has(id),
    findModelOnServer: async () => env.server,
    downloadModel: vi.fn(async (onProgress, { id }) => { onProgress(50); await env.loads?.(id); env.cached.add(id) }),
    deleteModel: vi.fn(async ({ id }) => { env.cached.delete(id) }),
}))

import BetterRecognition from '../../src/components/BetterRecognition.vue'
import { BETTER_MODEL, WHISPER_MODEL } from '../../src/utils/browserModels.js'
import { tryRecognizer } from '../../src/utils/betterTrial.js'
import { downloadModel } from '../../src/utils/modelCache.js'

const apps = []
const flush = async () => { for (let i = 0; i < 30; i++) await nextTick() }
async function open(language = 'de') {
    const root = document.body.appendChild(document.createElement('div'))
    const change = vi.fn()
    const spoken = ref(language)
    const app = createApp({ render: () => h(BetterRecognition, { language: spoken.value, onChange: change }) })
    app.mount(root)
    apps.push(app)
    await flush()
    const text = () => root.textContent.replace(/\s+/g, ' ')
    return { root, change, spoken, text, button: () => root.querySelector('button')?.textContent, press: async () => { root.querySelector('button').focus(); root.querySelector('button').click(); await flush() } }
}
beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(env, { mayWork: true, isWorthIt: true, result: 'fast', choice: null, cached: new Set([WHISPER_MODEL.id]), server: 'ready', loads: null })
})
afterEach(() => { while (apps.length) apps.pop().unmount(); document.body.innerHTML = '' })

describe('the choice of the better recognition', () => {
    it('is not there as long as the administrators have not loaded it', async () => {
        env.server = 'missing'
        expect((await open()).text()).toBe('')
    })

    it('tries the computer first, says the size, loads, tries again with sound, and is on', async () => {
        const page = await open()
        expect(page.text()).toMatch(/Fewer mistakes while you record.*a few seconds later.*needs a strong computer/)
        expect(page.button()).toBe('Try this computer')
        await page.press()
        expect(downloadModel).not.toHaveBeenCalled()
        expect(page.text()).toContain('376 MB are loaded once from Our Cloud')
        expect(page.button()).toBe('Load 376 MB')
        await page.press()
        expect(tryRecognizer).toHaveBeenCalledTimes(1)
        expect(page.text()).toContain('Switched on in this browser')
        expect(env.choice).toEqual({ is: 'on' })
        expect(page.change).toHaveBeenCalledTimes(1)
    })

    it('names no model where everybody reads it', async () => {
        const page = await open()
        page.root.querySelector('details').remove()
        expect(page.text()).not.toMatch(/Cohere|Nano|Whisper|model/i)
    })

    it('loads what has to take over as well, and says so in the size', async () => {
        env.cached.clear()
        const page = await open()
        await page.press()
        expect(page.button()).toBe('Load 456 MB')
        await page.press()
        expect(downloadModel.mock.calls.map(([, { id }]) => id)).toEqual([WHISPER_MODEL.id, BETTER_MODEL.id])
    })

    it('says it honestly if the computer cannot do it, is hopeless, or too slow, and leaves nothing behind', async () => {
        env.mayWork = false
        let page = await open()
        // One line, and no praise of something they cannot have
        expect(page.text()).toBe('Fewer mistakes while you record would need a computer with a strong graphics card, and a browser that may use it.')
        expect(page.button()).toBeUndefined()

        Object.assign(env, { mayWork: true, isWorthIt: false })
        page = await open()
        await page.press()
        expect(page.text()).toContain('This computer is too slow for it. Everything stays as it is.')
        expect(downloadModel).not.toHaveBeenCalled()

        Object.assign(env, { isWorthIt: true, result: 'too-slow' })
        page = await open()
        await page.press()
        await page.press()
        expect(page.text()).toContain('too slow for it at the moment. The loaded files are deleted')
        expect(env.cached.has(BETTER_MODEL.id)).toBe(false)
        expect(env.cached.has(WHISPER_MODEL.id)).toBe(true)
        expect(env.choice).toEqual({ is: 'too-slow' })
        expect(page.button()).toBe('Try again')
        expect((await open()).button()).toBe('Try again')
    })

    it('a fault says nothing about the speed: the files stay, and people can try again or delete them', async () => {
        env.result = 'failed'
        const page = await open()
        await page.press()
        await page.press()
        expect(page.text()).toContain('That did not work.')
        expect(page.text()).not.toContain('slow')
        expect(env.cached.has(BETTER_MODEL.id)).toBe(true)
        expect(env.choice).toBe(null)
        expect(labels(page)).toEqual(['Try again', 'Delete the files'])
        downloadModel.mockClear()
        env.result = 'fast'
        await page.press()
        expect(downloadModel).not.toHaveBeenCalled()
        expect(page.text()).toContain('Switched on')

        env.result = 'failed'
        env.choice = null
        const other = await open()
        await other.press()
        await other.press()
        other.root.querySelectorAll('button')[1].click()
        await flush()
        expect(env.cached.has(BETTER_MODEL.id)).toBe(false)
        expect(other.button()).toBe('Try this computer')
    })

    const labels = ({ root }) => [...root.querySelectorAll('button')].map(button => button.textContent)

    it('files that are there without a choice can be tried or deleted, also after a reload, and nobody loads 0 MB', async () => {
        env.cached.add(BETTER_MODEL.id)
        for (const server of ['ready', 'missing']) {
            env.server = server
            const page = await open()
            expect(page.text()).toContain('The files are in this browser, but it is not switched on.')
            expect(labels(page)).toEqual(['Try again', 'Delete the files'])
        }
        const page = await open()
        await page.press()
        expect(downloadModel).not.toHaveBeenCalled()
        expect(page.text()).toContain('Switched on')
    })

    it('says that a recording could not begin with it, and lets people try again', async () => {
        env.cached.add(BETTER_MODEL.id)
        env.choice = { is: 'late' }
        const page = await open()
        expect(page.text()).toContain('At the start of a recording, your computer was not ready in time. Since then, recordings use the simpler recognition.')
        expect(labels(page)).toEqual(['Try again', 'Delete the files'])
        await page.press()
        expect(env.choice).toEqual({ is: 'on' })
        expect(page.text()).toContain('Switched on')
    })

    it.each([
        ['says so before', async () => ({ quota: 200e6, usage: 0 }), null],
        ['only notices it while loading', async () => ({ quota: 1e12, usage: 0 }), Object.assign(new Error('x'), { name: 'QuotaExceededError' })],
    ])('a browser without room %s: it is said, and nobody tries again and again', async (_, estimate, problem) => {
        vi.stubGlobal('navigator', { storage: { estimate } })
        if (problem) env.loads = async () => { throw problem }
        const page = await open()
        await page.press()
        await page.press()
        expect(page.text()).toContain('This browser has too little space for it.')
        expect(page.text()).not.toContain('Loading did not work')
        vi.unstubAllGlobals()
    })

    it('goes on after a download that broke off', async () => {
        env.loads = async () => { throw new Error('offline') }
        const page = await open()
        await page.press()
        await page.press()
        expect(page.text()).toContain('Loading did not work. Just try again, whole files that have arrived are kept.')
        expect(env.choice).toBe(null)
        env.loads = null
        await page.press()
        expect(page.text()).toContain('Switched on')
        expect(page.text()).not.toContain('did not work')
    })

    it('can be switched off, also if the administrators have removed it meanwhile', async () => {
        Object.assign(env, { choice: { is: 'on' }, server: 'missing' })
        env.cached.add(BETTER_MODEL.id)
        const page = await open()
        expect(page.button()).toBe('Switch off and delete the files')
        await page.press()
        expect(env.choice).toBe(null)
        expect(env.cached).toEqual(new Set([WHISPER_MODEL.id]))
        expect(page.change).toHaveBeenCalled()
        expect(page.text()).toBe('')
    })

    it('offers to load it again if the browser has tidied up', async () => {
        env.choice = { is: 'on' }
        const page = await open()
        expect(page.text()).not.toContain('Switched on')
        expect(page.button()).toBe('Load 376 MB')
    })

    it('says for which languages it is, and only them', async () => {
        const page = await open('fr')
        expect(page.text()).toContain('So far, this works for German and English only.')
        expect(page.button()).toBeUndefined()
        page.spoken.value = 'en'
        await flush()
        expect(page.button()).toBe('Try this computer')
    })

    it('without a mouse people stay there when the button they pressed is gone', async () => {
        const page = await open()
        let goOn
        env.loads = () => new Promise((resolve) => { goOn = resolve })
        await page.press()
        await page.press()
        expect(page.root.querySelector('progress').dataset.value).toBe('50')
        expect(page.root.querySelector('button')).toBeNull()
        expect(document.activeElement).toBe(page.root.querySelector('.better'))
        goOn()
        await flush()
        expect(page.text()).toContain('Switched on')
    })
})
