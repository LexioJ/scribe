import { createFakeTiptap } from './fakeTiptap.js'

const PUSH_AFTER_MS = 200
const AUTOSAVE_AFTER_MS = 1000
const AUTOSAVE_EVERY_MS = 10_000

/**
 * Nextcloud Text with what decides about its conflict view, in the order of its source: useSaveService.ts, SyncService.ts,
 * SaveService.ts, useIndexedDbProvider.ts and Editor.vue or CollaborativeEditor.vue in 8.0.0 (Nextcloud 34), 9.0.0 and 9.0.3 (35).
 *
 * - A change leaves the page after 0.2 s. Only the answer raises the version. 8.0.0 marks the copy in the browser before that,
 *   9.0.0 with the answer, 9.0.3 with the change itself.
 * - save() stores the whole text, but with the version known so far. 9.0.3 sends the changes first.
 * - Nothing sets or clears the mark once the editor is closed, although closing stores the document.
 * - 8.0.0 only marks changes that can be undone. Those of Scribe cannot, those of people can. Here all of them count.
 * - Without anything stored or sent the page has the version -1. Up to 9.0.0, save() sends that: the server writes the file, and
 *   then its database refuses the version (500). From then on the file is another one than it knows, and it stores nothing (409).
 * - A file written by anybody else forgets its document. A copy with a mark is a conflict then, one without is thrown away.
 *
 * @param {'8.0.0'|'9.0.0'|'9.0.3'} version
 * @param {Map<number, string>} files what stands on the server, by ID
 */
export function createFakeTextApp(version, files, { requestMs = 100 } = {}) {
    const isOld = version === '8.0.0'
    const pushesFirst = version === '9.0.3'
    const documents = new Map() // on the server
    const copies = new Map() // in the browser
    const components = new Set()
    const request = () => new Promise(resolve => setTimeout(resolve, requestMs))
    let documentCount = 0
    const app = {
        /** IDs of files at which somebody has seen both texts */
        conflicts: [],
        saves: 0,
        /** What the server has refused */
        problems: [],
        /** false: the server takes the text, but never says that this version is stored */
        confirms: true,
        /** false: the changes of the page never arrive */
        receives: true,
        /** true: every request to store something fails, for example without a connection */
        refuses: false,
        isMarked: fileId => Boolean(copies.get(fileId)?.dirty),
        /** The server, or anybody else beside Text, writes the file */
        write(fileId, content) {
            files.set(fileId, content)
            documents.delete(fileId)
        },
        /** Text itself knows that the file is another one, and shows both texts or opens it anew */
        collide() { components.forEach((component) => { component.hasSyncCollision = component.dirty = true }) },
        /** The browser is gone from one moment to the next */
        crash() { components.forEach(({ unmount }) => unmount()) },
    }

    async function createEditor({ el, fileId, onLoaded }) {
        const open = () => {
            if (!documents.has(fileId)) documents.set(fileId, { base: ++documentCount, steps: 0, saved: 0, content: files.get(fileId) })
            return documents.get(fileId)
        }
        await request()
        const before = copies.get(fileId)
        if (before && before.base !== open().base) {
            if (before.dirty) app.conflicts.push(fileId)
            copies.delete(fileId)
        }
        const document = open()
        const copy = copies.get(fileId) ?? { dirty: false, base: document.base }
        copies.set(fileId, copy)

        const tiptap = createFakeTiptap()
        const { state } = tiptap
        tiptap.commands.setContent(files.get(fileId).split('\n\n').map(line => line === '---' ? '<hr>' : line.startsWith('# ') ? `<h1>${line.slice(2)}</h1>` : `<p>${line}</p>`).join(''))
        const serialize = () => state.doc.children.map(child => child.type.name === 'horizontalRule' ? '---' : child.type.name === 'heading' ? `# ${child.plainText}` : child.plainText).filter(Boolean).join('\n\n')

        let isMounted = true
        let pending = 0 // changes that have not left the page
        let known = document.steps || document.saved || -1 // the version the page knows
        let changed = 0 // … that has the latest changes of this page
        let savedVersion = document.saved
        let lastAttempt = 0
        let pushTimer = null
        let autosaveTimer = null
        let pushing = null

        const component = { syncService: { get version() { return known } }, saveService: pushesFirst ? { pushChanges() {} } : {}, editor: tiptap, dirty: false, whenSynced: Promise.resolve().then(() => { component.dirty ||= copy.dirty }), unmount: () => { isMounted = false; clearTimeout(pushTimer); clearTimeout(autosaveTimer) } }
        function mark(isDirty) {
            if (!isMounted) return
            component.dirty = isDirty
            copy.dirty = isDirty
        }
        const lookAgain = () => { if (!isOld) mark((pushesFirst && pending > 0) || savedVersion < changed) }
        function autosave() {
            clearTimeout(autosaveTimer)
            autosaveTimer = setTimeout(() => save().catch(() => {}), isOld ? 30_000 : Math.max(AUTOSAVE_AFTER_MS, lastAttempt + AUTOSAVE_EVERY_MS - Date.now()))
        }
        let isInitial = false
        async function push() {
            clearTimeout(pushTimer)
            pushTimer = null
            const sent = pending
            if (!sent) return
            if (isOld && !isInitial) mark(true)
            isInitial = false
            await request()
            if (!app.receives) return
            pending -= sent
            document.steps++
            if (!isMounted) return
            known = changed = document.steps
            lookAgain()
            autosave()
        }
        const pushSoon = () => { pushTimer ??= setTimeout(() => { pushing = push() }, PUSH_AFTER_MS) }
        async function save() {
            app.saves++
            if (pushesFirst) {
                await pushing
                await push()
            }
            const [sent, content] = [known, serialize()]
            lastAttempt = Date.now()
            await request()
            if (app.refuses) throw new Error('No connection')
            // The document was forgotten meanwhile: the server refuses the session
            if (documents.get(fileId) !== document) throw new Error('412')
            const refuse = (status) => {
                app.problems.push(status)
                throw new Error(status)
            }
            if (files.get(fileId) !== document.content) refuse('409')
            files.set(fileId, content)
            if (sent < 0 && !pushesFirst) refuse('500')
            document.content = content
            if (app.confirms) document.saved = Math.max(document.saved, sent)
            if (!isMounted) return
            savedVersion = document.saved
            if (isOld && app.confirms) mark(false)
            lookAgain()
            clearTimeout(autosaveTimer)
            if (!isOld && savedVersion < changed) autosave()
        }

        const change = (work) => (...args) => {
            const { doc } = state
            work(...args)
            if (state.doc === doc || state.doc.eq(doc)) return
            pending++
            lookAgain()
            pushSoon()
        }
        tiptap.view.dispatch = change(tiptap.view.dispatch)
        tiptap.commands.setContent = change(tiptap.commands.setContent)
        // Until 9.0.3, the text of the file itself is sent as a change if nothing was stored yet
        if (!document.saved && !pushesFirst) {
            pending++
            isInitial = true
            pushSoon()
        }
        el.innerHTML = '<div class="ProseMirror"></div>'
        el.firstChild.editor = tiptap
        tiptap.view.dom = el.firstChild
        components.add(component)
        setTimeout(onLoaded)
        return {
            save,
            insertAtCursor() {},
            destroy() {
                const isDirty = component.dirty
                component.unmount()
                el.innerHTML = ''
                if (isDirty) save().catch(() => {})
                setTimeout(() => components.delete(component), 2000)
            },
        }
    }
    window.OCA = { Text: { createEditor, editorComponents: components } }
    return app
}
