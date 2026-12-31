import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

it('was there before Talk, also if the scripts of Scribe load it a second time under another address', async () => {
    await import('../../src/talk/firstKeys.js') // with ?v=, before all apps
    const talk = vi.fn()
    window.addEventListener('keydown', talk, true)
    vi.resetModules()
    const { hearFirst } = await import('../../src/talk/firstKeys.js')
    const stop = hearFirst({ keydown: () => 'ours' })
    const press = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }))
    press()
    expect(talk).not.toHaveBeenCalled()
    stop()
    press()
    expect(talk).toHaveBeenCalledOnce()
    window.removeEventListener('keydown', talk, true)
})

it('needs no other file: all of Talk would wait for it', () => {
    expect(readFileSync('src/talk/firstKeys.js', 'utf8')).not.toMatch(/^import /m)
})
