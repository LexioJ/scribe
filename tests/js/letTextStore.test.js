// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { createFakeTextApp } from './fakeTextApp.js'
import { letTextStore, TextProblem } from '../../src/utils/letTextStore.js'

const pass = ms => vi.advanceTimersByTimeAsync(ms)
/** Whatever comes of it, without anybody waiting */
const watched = (work) => { const end = { state: 'open' }; work.then(() => { end.state = 'done' }, (err) => { end.state = err }); return end }
let files, app

beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.useRealTimers(); delete window.OCA; document.body.innerHTML = '' })

/** Somebody types, and the browser is gone before Text has stored it */
async function crashWhileWriting(words = 'Neu.') {
    const el = document.body.appendChild(document.createElement('div'))
    let isLoaded = false
    const opening = window.OCA.Text.createEditor({ el, fileId: 7, onLoaded: () => { isLoaded = true } })
    await pass(500)
    await opening
    expect(isLoaded).toBe(true)
    el.firstChild.editor.commands.setContent(`<h1>Runde</h1><p>${words}</p>`)
    await pass(450) // sent, not stored
    app.crash()
    el.remove()
    window.OCA.Text.editorComponents.clear()
}
async function openAgain() {
    const el = document.body.appendChild(document.createElement('div'))
    const opening = window.OCA.Text.createEditor({ el, fileId: 7, onLoaded() {} })
    await pass(500)
    await opening
}

describe.each(['8.0.0', '9.0.0', '9.0.3'])('Text %s after a crash', (version) => {
    beforeEach(async () => {
        files = new Map([[7, '# Runde\n\nAlt.']])
        app = createFakeTextApp(version, files)
        await crashWhileWriting()
    })

    it('written into the file without Text, it asks which version is right', async () => {
        expect(app.isMarked(7)).toBe(true)
        app.write(7, '# Runde\n\nNeu. Und der Rest.')
        await openAgain()
        expect(app.conflicts).toEqual([7])
    })
    it('Text comes first: nothing is left to ask, and the number of the file stays', async () => {
        const end = watched(letTextStore(7))
        await pass(10_000)
        expect(end.state).toBe('done')
        expect(app.isMarked(7)).toBe(false)
        app.write(7, '# Runde\n\nNeu. Und der Rest.')
        await openAgain()
        expect(app.conflicts).toEqual([])
        expect(files.get(7)).toBe('# Runde\n\nNeu. Und der Rest.')
    })
    it('nobody sees or reaches it, and nothing of it stays', async () => {
        const field = document.body.appendChild(document.createElement('input'))
        field.focus()
        const before = document.body.children.length
        const end = watched(letTextStore(7))
        await pass(300)
        const place = document.body.lastElementChild
        expect([place.inert, place.style.visibility]).toEqual([true, 'hidden'])
        await pass(10_000)
        expect([end.state, document.body.children.length, document.activeElement]).toEqual(['done', before, field])
    })
    it('Text cannot store: it says so in time, and leaves nothing open', async () => {
        app.refuses = true
        const end = watched(letTextStore(7))
        await pass(36_000)
        expect(end.state).toBeInstanceOf(TextProblem)
        expect(document.body.children).toHaveLength(0)
    })
})

describe('Text does not open the document', () => {
    it('there is no Text', async () => {
        const end = watched(letTextStore(7))
        await pass(11_000)
        expect(end.state).toBeInstanceOf(TextProblem)
    })
    it('it never answers, and what comes too late is closed at once', async () => {
        const destroy = vi.fn()
        let answer
        window.OCA = { Text: { editorComponents: new Set(), createEditor: () => new Promise((resolve) => { answer = resolve }) } }
        const end = watched(letTextStore(7))
        await pass(36_000)
        expect(end.state).toBeInstanceOf(TextProblem)
        answer({ destroy })
        await pass(1)
        expect(destroy).toHaveBeenCalledOnce()
    })
})

it('nobody but Text touches the copy it keeps in this browser: its name is another one in every version', () => {
    const all = folder => readdirSync(folder).flatMap(name => statSync(`${folder}/${name}`).isDirectory() ? all(`${folder}/${name}`) : [`${folder}/${name}`])
    expect(all('src').filter(name => /\.(js|vue)$/.test(name) && /deleteDatabase|text-file-/.test(readFileSync(name, 'utf8')))).toEqual([])
})
