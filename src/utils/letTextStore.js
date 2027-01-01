import { limited } from './limited.js'
import { waitFor } from './waitFor.js'

/** All of it. Whoever waits for this has a minute, see limited(). */
const PATIENCE_MS = 35_000
/** Text sends its last changes a moment after it has loaded */
const CALM_MS = 2000
const LOOK_MS = 250

/** Text itself could not open or store the document, although everything else may work */
export class TextProblem extends Error {}

/**
 * Text keeps a copy of every document in the browser, with a mark as long as something in it is not stored. After a crash it is
 * still there, and whoever writes into the file then gets a conflict: Text shows both versions beside each other, here and in
 * Files. So Text comes first: it opens the document where nobody sees it, and stores what it has. Then the file can be written,
 * and keeps its number, with everything that belongs to it: sound, shares, tags.
 *
 * Nothing here touches the copy itself. Only Text knows what it means.
 *
 * @param {number} fileId
 * @returns {Promise<void>} rejects with a TextProblem if the mark is still there
 */
export async function letTextStore(fileId) {
    const end = Date.now() + PATIENCE_MS
    const left = () => Math.max(0, end - Date.now())
    if (!await waitFor(() => window.OCA?.Text?.createEditor, 10_000)) throw new TextProblem('Text is not there')
    // It needs a size, and nobody may get into it
    const place = Object.assign(document.createElement('div'), { inert: true, ariaHidden: 'true' })
    place.style.cssText = 'position: fixed; inset-inline-start: -10000px; inset-block-start: 0; width: 800px; height: 600px; overflow: hidden; visibility: hidden'
    document.body.append(place)
    const focused = document.activeElement
    let isGone = false
    let instance = null
    try {
        let onLoaded
        const loaded = new Promise((resolve) => { onLoaded = resolve })
        const creating = window.OCA.Text.createEditor({ el: place, fileId, readOnly: false, autofocus: false, onLoaded })
        creating.then((late) => { if (isGone) late.destroy() }).catch(() => {})
        instance = await limited(creating, left())
        instance.onLoaded?.(onLoaded) // up to NC 34
        await limited(loaded, left())
        const find = () => [...window.OCA.Text.editorComponents ?? []].find(own => own?.editor?.view?.dom && place.contains(own.editor.view.dom))
        if (!window.OCA.Text.editorComponents) {
            // Nobody has promised that. Then nobody knows about the mark, but Text has had its chance.
            await limited(Promise.resolve(instance.save?.()), left()).catch(() => {})
            return await new Promise(resolve => setTimeout(resolve, CALM_MS))
        }
        const text = await waitFor(find, left())
        if (!text) throw new Error('Text says that it has loaded, but there is no editor')
        await limited(Promise.resolve(text.whenSynced), left())
        await store(find, instance, left)
    } catch (err) {
        throw err instanceof TextProblem ? err : new TextProblem(err?.message)
    } finally {
        isGone = true
        instance?.destroy()
        place.remove()
        // Text may have taken it all the same
        if (focused !== document.activeElement && focused?.isConnected && document.activeElement === document.body) focused.focus({ preventScroll: true })
    }
}

async function store(find, instance, left) {
    for (let calmSince = null; left() > 0; await new Promise(resolve => setTimeout(resolve, LOOK_MS))) {
        const text = find()
        if (!text) throw new TextProblem('Text has closed the document')
        // It asks already which version is right: only people can answer that
        if (text.hasSyncCollision || text.hasOutdatedDocument) throw new TextProblem('Text has two versions')
        if (text.dirty) {
            calmSince = null
            await limited(Promise.resolve(instance.save?.()), left()).catch(() => {})
        } else {
            calmSince ??= Date.now()
            if (Date.now() - calmSince >= CALM_MS) return
        }
    }
    throw new TextProblem('Text could not store its copy')
}
