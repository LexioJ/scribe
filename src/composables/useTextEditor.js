import { ref, shallowRef, markRaw, onBeforeUnmount } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { debug, warn, error } from '../utils/logger.js'
import { renewBubbles } from '../utils/nameBubbles.js'
import { listSaid, renameInNotes } from '../utils/notesDocument.js'
import { PARAGRAPHS, cutLong, groupSections, joinText } from '../utils/sections.js'
import { appendSection, assignPerson, continueSection, countWord, currentSection, findBeginning, hasSection, linkAccounts, listCuts, listSections, listSpoken, renameSections, replaceWord, selectedWord, splitSection, textWithOverviewAbove, timeRange, withoutUndo, writeEnd } from '../utils/transcriptDocument.js'
import { writeMarkdown, writeText } from '../utils/transcriptText.js'
import { limited } from '../utils/limited.js'
import { isOnDay, momentOf, timeOf, withRemark } from '../utils/moment.js'
import { validateTranscriptText, validateSpeakerName, sanitizeUserId, escapeHTML } from '../utils/validation.js'
import { tellError } from '../utils/tell.js'

// Generous for slow computers: what is said meanwhile is not lost
const LOAD_TIMEOUT_MS = 45_000
const TIPTAP_TIMEOUT_MS = 10_000
// Text sends its changes after 0.2 s, and only then it knows that they are not stored
const SETTLE_LOOK_MS = 300
const VERSION_TIMEOUT_MS = 3000 // … and gets its first version with the answer
const SETTLE_CALM_LOOK_MS = 1000 // nobody waits for it
const MAX_REFUSALS = 3

/** Look ten times a second; null if it does not come in time */
async function waitFor(find, ms) {
    for (const end = Date.now() + ms; ; await new Promise(resolve => setTimeout(resolve, 100))) {
        const found = find()
        if (found) return found
        if (Date.now() >= end) return null
    }
}

// Nextcloud Text's official editor API (window.OCA.Text.createEditor) can only
// append (insertAtCursor); setContent(markdown) was a silent no-op on NC 34. So
// we write through the underlying TipTap editor:
//
// - NC 35: TipTap registers itself as `.editor` on its .ProseMirror element.
//   The API instance has no onLoaded() method and no `.vm` any more; onLoaded is
//   an option of createEditor().
// - NC 34: with `window._oc_debug = true` set BEFORE createEditor, the instance
//   exposes its Vue 2 component tree as `.vm`; one child holds the TipTap editor.
//
// If neither path finds TipTap, the document did not open: Text also says "loaded" when the server has refused
// its request, for example to a page that is older than the Text app. Then nothing written would ever arrive.
// With `goesOnWithout` the text is collected here instead, see collectOnly().
//
// insertAtCursor remains as append-only fallback for a TipTap that breaks later.
export function useTextEditor() {
    // shallowRef + markRaw: the OCA.Text editor instance uses JS private class
    // fields (#t, #n, ...). A regular ref() wraps its value in a Vue 3 reactive
    // Proxy, and calling a method that reads a private field through that Proxy
    // throws "Cannot read private member #t from an object whose class did not
    // declare it" (private fields are looked up by the exact class the method
    // is defined on, and a Proxy is not that class). shallowRef avoids deep
    // reactivity on the stored value, and markRaw marks the instance itself so
    // it's never wrapped even if something else later puts it in a reactive().
    const editor = shallowRef(null)
    const isEditorReady = ref(false)
    const editorContainer = ref(null)

    let headerHtml = ''
    let startedAt = null // Date and time as written below the title; null: somebody else has written it
    let headerTitleText = '' // Plain title text, kept alongside headerHtml for getContent()'s plain-text builder
    let format = 'dialogue' // 'dialogue': name and time per section, 'plain': text only
    let segments = [] // [{ speaker, text, startTime, endTime, speakerInfo, startsSection? }]
    let tiptapEditor = null // Cached live TipTap instance found via the _oc_debug .vm walk
    let brokenTiptap = null
    let hasWarnedNoTiptap = false
    let untouchedHtml = ''
    /** The document did not open. What is said is collected here, and nobody can change it. */
    const hasFailed = ref(false)
    const collectedText = shallowRef('') // … to read meanwhile
    let remark = '' // stands behind it
    let beganAt = '' // as startedAt, but always there
    let endedAt = ''
    let opened = {} // the latest attempt. Whatever comes later from another one, nobody waits for it any more
    let isPart = false // `segments` are only what was dictated after the rest was finished

    /**
     * Recursively walk a Vue 2 component's $children tree (as exposed via the
     * editor instance's `.vm` when window._oc_debug is set) looking for the
     * child that exposes `.editor.commands` — the live TipTap/ProseMirror
     * editor. Depth-limited since this is walking an unbounded component tree.
     * @param {Object} vueInstance - A Vue 2 component instance
     * @param {number} depth - Remaining recursion depth
     * @returns {Object|null} The TipTap editor instance, or null if not found
     */
    function findTiptapEditor(vueInstance, depth = 6) {
        if (!vueInstance || depth < 0) {
            return null
        }
        if (vueInstance.editor?.commands) {
            return vueInstance.editor
        }
        const children = vueInstance.$children || []
        for (const child of children) {
            const found = findTiptapEditor(child, depth - 1)
            if (found) {
                return found
            }
        }
        return null
    }

    /**
     * Up to NC 34, Text has its editor from the beginning, in an element nobody sees. It only comes onto the page with a
     * document that has opened, and until then everything written into it goes nowhere.
     */
    function isOnPage(found, container) {
        try {
            return container.contains(found.view.dom)
        } catch {
            return false // TipTap throws without a view
        }
    }

    function resolveSpeakerName(segment, speakerInfo) {
        if (speakerInfo?.assignedUser) {
            const sanitizedUserId = sanitizeUserId(speakerInfo.assignedUser.id)
            const nameValidation = validateSpeakerName(speakerInfo.assignedUser.displayName || sanitizedUserId)
            return {
                name: nameValidation.valid ? nameValidation.sanitized : sanitizedUserId,
                isUser: true,
            }
        }
        if (speakerInfo?.name) {
            const nameValidation = validateSpeakerName(speakerInfo.name)
            return {
                name: nameValidation.valid ? nameValidation.sanitized : `Speaker ${segment.speaker}`,
                isUser: false,
            }
        }
        return { name: `Speaker ${segment.speaker}`, isUser: false }
    }

    /** Name shown above a section; people with an account are marked with "@" */
    function displayName(segment) {
        const { name, isUser } = resolveSpeakerName(segment, segment.speakerInfo)
        return `${isUser ? '@' : ''}${name}`
    }

    function formatSegmentHtml(seg) {
        const body = `<p>${escapeHTML(seg.text)}</p>`
        return format === 'plain'
            ? body
            : `<p><strong>${escapeHTML(displayName(seg))}</strong> <em>${timeRange(seg)}</em></p>${body}`
    }

    // Fallback-mode-only state: once we've appended the header via insertAtCursor
    // we must not append it again on subsequent (new-segment-only) renders.
    let fallbackHeaderInserted = false

    function warnNoTiptapOnce() {
        if (hasWarnedNoTiptap) {
            return
        }
        hasWarnedNoTiptap = true
        warn('No working TipTap editor found. Text is only appended; every segment becomes its own section.')
    }

    /**
     * Text replaces its editor when the file was changed on the server, which
     * happens after a more accurate transcript was written. Use the visible one.
     */
    function findCurrentTiptap() {
        const visible = editorContainer.value?.querySelector('.ProseMirror')?.editor
        if (visible && visible !== brokenTiptap && visible !== tiptapEditor) tiptapEditor = markRaw(visible)
        showNames()
    }

    /** Only a matter of the look: whatever goes wrong there, the transcript goes on */
    function showNames() {
        try {
            renewBubbles(tiptapEditor)
        } catch (err) {
            debug('Could not take over the names in the text', err)
        }
    }

    /** Run a change on the live document; false if there is no working TipTap editor */
    function editDocument(change) {
        findCurrentTiptap()
        if (!tiptapEditor) return false
        try {
            change()
            return true
        } catch (err) {
            error(`Failed to write to the TipTap editor: ${err?.message}`, err)
            brokenTiptap = tiptapEditor // Stop retrying a broken instance
            tiptapEditor = null
            return false
        }
    }

    /**
     * Call a function with the live editor, for everything beside the transcript.
     * A problem there must not stop the transcript.
     *
     * @returns {any} what the function returns; undefined without an editor or after a problem
     */
    function inDocument(change, ...args) {
        findCurrentTiptap()
        if (!tiptapEditor) return undefined
        try {
            return change(tiptapEditor, ...args)
        } catch (err) {
            error('Could not work on the document', err)
            return undefined
        }
    }

    /** Without TipTap we can only append, so changes to existing sections are not shown */
    function appendViaApi(html) {
        warnNoTiptapOnce()
        try {
            editor.value.insertAtCursor?.(`${fallbackHeaderInserted ? '' : headerHtml}${html}`)
            fallbackHeaderInserted = true
        } catch (err) {
            error(`Failed to insert content via insertAtCursor fallback: ${err?.message}`, err)
        }
    }

    function writeSegment(segment) {
        const last = groupSections(segments).at(-1)
        // Somebody has removed it, or given away its end: then this begins a new one anyway
        const isGone = last && inDocument(hasSection, last, format !== 'plain') === false
        const pieces = isGone ? [segment] : cutLong(last, segment, format === 'plain' ? PARAGRAPHS : {})
        pieces.forEach(writePiece)
    }

    /** Whom somebody has given this section to by hand, null if it still has the name of its voice */
    function correctedName({ startTime, endTime, ...section }) {
        const written = getSections().findLast(({ start, end }) => start === Math.floor(startTime) && end === Math.floor(endTime))
        return written && written.name !== displayName(section).replace(/^@/, '') ? { name: written.name, userId: written.userId } : null
    }

    function writePiece(segment) {
        const before = groupSections(segments)
        const after = groupSections([...segments, segment])
        const section = after.at(-1)
        const isLonger = after.length > before.length
        const continues = !isLonger && section?.text !== before.at(-1)?.text
        if (!continues) completeSentence(before.findLast(({ speaker }) => speaker === segment.speaker), segment)
        segments.push(segment)
        if (!isLonger && !continues) return // Nothing but punctuation
        // For people it is one speech, however many sections it has
        const heading = format === 'plain' ? null : (segment.goesOn && correctedName(before.at(-1))) || displayName(segment)

        const written = editDocument(() => {
            if (continues && continueSection(tiptapEditor, before.at(-1), section, segment.text, heading !== null)) return
            // A new section, or the user removed the one this belonged to
            segment.startsSection = true
            const [added] = groupSections([segment])
            if (added) appendSection(tiptapEditor, added, heading)
        })
        if (hasFailed.value) showCollected()
        else if (!written) appendViaApi(formatSegmentHtml(segment))
    }

    /**
     * Captions of Talk deliver the full stop with the next sentence of the same
     * person. Somebody else may have spoken in between.
     */
    function completeSentence(section, { speaker, text }) {
        const mark = text.match(/^\s*([.!?…]+)/)?.[1]
        if (!mark || !section) return
        const last = segments.findLast(segment => segment.speaker === speaker)
        last.text = joinText(last.text, mark)
        editDocument(() => continueSection(tiptapEditor, section, section, mark, format !== 'plain'))
    }

    /** What the document would contain, with everything that was said */
    const collect = () => ({
        title: headerTitleText,
        moment: withRemark(`${beganAt}${endedAt && ` – ${endedAt}`}`, remark),
        sections: groupSections(segments).map(({ speaker, speakerInfo, startTime, endTime, text }) => ({
            name: format === 'plain' ? null : resolveSpeakerName({ speaker }, speakerInfo).name,
            userId: speakerInfo?.assignedUser ? sanitizeUserId(speakerInfo.assignedUser.id) || null : null,
            startTime,
            endTime,
            text,
        })),
    })
    const showCollected = () => { collectedText.value = writeText(collect()) }

    /** Give up on the document, not on what is said */
    function collectOnly() {
        opened = {}
        try {
            editor.value?.destroy()
        } catch (err) {
            warn('Could not close what is left of the editor', err)
        }
        editor.value = null
        tiptapEditor = null
        hasFailed.value = true
        isPart = false
        isEditorReady.value = true
        showCollected()
    }

    /** From here on collectOnly() can take over, also if there is no file yet */
    function begin({ container, title = null, documentFormat = 'dialogue', remark: said = '', began = new Date() }) {
        remark = said
        opened = {}
        format = documentFormat
        isPart = false
        editorContainer.value = container
        segments = []
        tiptapEditor = null
        brokenTiptap = null
        hasWarnedNoTiptap = false
        fallbackHeaderInserted = false
        hasFailed.value = false
        endedAt = ''
        beganAt = momentOf(began)
        headerTitleText = title || t('scribe', 'Voice Transcription')
    }

    /**
     * @param {string} options.remark what everybody has to know who reads it later
     * @param {Date} options.began when the recording has begun, which may be long before its document
     * @param {boolean} options.goesOnWithout if the document does not open, collect the text instead of failing
     */
    async function initEditor({ fileId, container, readOnly = false, title = null, documentFormat = 'dialogue', isExisting = false, goesOnWithout = false, remark: said = '', began = new Date() }) {
        begin({ container, title, documentFormat, remark: said, began })
        const own = opened
        const isClosed = () => own !== opened
        try {
            // Its script comes after ours, and a link can open a transcript right away
            if (!await waitFor(() => window.OCA?.Text?.createEditor, TIPTAP_TIMEOUT_MS)) {
                throw new Error('Text app not available')
            }
            if (isClosed()) return

            debug('Editor: Using title', headerTitleText)
            startedAt = isExisting ? null : beganAt
            headerHtml = `<h1>${escapeHTML(headerTitleText)}</h1><p><em>Scribe - ${escapeHTML(withRemark(beganAt, remark))}</em></p><hr>`

            // Only needed for the NC 34 fallback in findTiptapEditor()
            window._oc_debug = true

            let onLoaded
            const loaded = new Promise((resolve) => { onLoaded = resolve })

            const creating = window.OCA.Text.createEditor({
                el: container,
                fileId: fileId,
                readOnly: readOnly,
                autofocus: false,
                onLoaded, // NC 35+
            })
            const instance = await limited(creating, LOAD_TIMEOUT_MS).catch((err) => {
                creating.then(late => late.destroy()).catch(() => {})
                throw err
            })
            if (isClosed()) return instance.destroy()
            editor.value = markRaw(instance)
            instance.onLoaded?.(onLoaded) // up to NC 34

            // Wait for the Yjs session to sync before writing content
            let timeoutId
            const timeout = new Promise((resolve, reject) => {
                timeoutId = setTimeout(() => reject(new Error('Timed out waiting for Text editor to load')), LOAD_TIMEOUT_MS)
            })
            try {
                await Promise.race([loaded, timeout])
            } finally {
                clearTimeout(timeoutId)
            }

            // TipTap registers itself on its DOM element. NC 34 and older are
            // additionally covered by walking the instance's component tree.
            // On a slow computer "loaded" comes before the editor is on the page.
            // Text says "loaded" as well if it could not open the document.
            const find = () => {
                const shown = container.querySelector('.ProseMirror')?.editor
                const inside = shown ? null : findTiptapEditor(instance.vm)
                return shown ?? (inside && isOnPage(inside, container) ? inside : null)
            }
            const foundTiptapEditor = await waitFor(() => isClosed() || find(), TIPTAP_TIMEOUT_MS)
            if (isClosed()) return
            if (!foundTiptapEditor) throw new Error('Text says that it has loaded, but there is no editor')
            tiptapEditor = markRaw(foundTiptapEditor)
            showNames()

            // Text gives it no name, and a screen reader only says "edit"
            container.querySelector('.ProseMirror')?.setAttribute('aria-label', t('scribe', 'Text of the transcript'))

            isEditorReady.value = true
            if (!isExisting) {
                // true: save the change
                editDocument(() => withoutUndo(tiptapEditor, () => tiptapEditor.commands.setContent(headerHtml, true)))
                untouchedHtml = tiptapEditor?.getHTML?.() ?? ''
                // Otherwise the line below the title is selected and looks marked
                tiptapEditor?.commands.setTextSelection?.(1)
            }

            // Remove focus from editor so keyboard shortcuts work
            setTimeout(() => {
                document.body.focus()
            }, 50)

        } catch (err) {
            if (isClosed()) return
            error(`Failed to initialize Text editor: ${err?.message}`, err)
            if (goesOnWithout) {
                collectOnly()
                return
            }
            tellError(t('scribe', 'Failed to initialize editor'))
            isEditorReady.value = false
            throw err
        }
    }

    /** A dictation goes on: from now on write below what is there, which stays as it is */
    function beginPart() {
        format = 'plain'
        segments = []
        startedAt = null
        beganAt = momentOf(new Date())
        endedAt = ''
        isPart = true
    }

    /** How many paragraphs at the end of the document were dictated since beginPart(), 0 for everything */
    const countPart = () => isPart ? groupSections(segments).length : 0

    /** Somebody may have shared it for reading only */
    function isChangeable() {
        findCurrentTiptap()
        return Boolean(tiptapEditor) && tiptapEditor.isEditable !== false
    }

    /**
     * Write a finalized segment at the end of the transcript.
     *
     * @param {Object} segment - Segment data to insert
     * @param {string} segment.speaker - Speaker ID (A, B, C, D)
     * @param {string} segment.text - Transcript text content
     * @param {number} segment.startTime - Segment start time in seconds
     * @param {number} segment.endTime - Segment end time in seconds
     * @param {Object} speakerInfo - Speaker metadata for formatting
     */
    function insertFinalizedSegment(segment, speakerInfo) {
        if (!isEditorReady.value || (!editor.value && !hasFailed.value)) {
            warn('Editor not ready, skipping finalized segment insertion')
            return
        }

        if (!segment.text?.trim()) {
            warn('Empty segment, skipping')
            return
        }

        // SECURITY: Validate and sanitize transcript text before insertion
        const textValidation = validateTranscriptText(segment.text)
        if (!textValidation.valid) {
            error('Rejected invalid segment text', { error: textValidation.error, text: segment.text })
            return
        }

        writeSegment({
            // One person dictates, and nobody sees a name: another voice must not end the paragraph. The same in TranscriptWriter
            speaker: format === 'plain' ? null : segment.speaker,
            text: textValidation.sanitized,
            startTime: segment.startTime,
            endTime: segment.endTime,
            // A copy: refreshSpeakers() has to know the name written so far
            speakerInfo: speakerInfo && { ...speakerInfo },
        })
    }

    /** Apply changed names to every section of the affected speakers. */
    function refreshSpeakers(speakers) {
        const byId = new Map(speakers.map(s => [s.id, s]))
        const before = groupSections(segments)
        segments = segments.map(seg => ({ ...seg, speakerInfo: { ...(byId.get(seg.speaker) ?? seg.speakerInfo) } }))
        if (hasFailed.value) showCollected()
        if (format === 'plain') return
        const changes = groupSections(segments)
            .map((section, i) => ({ section, from: displayName(before[i]), to: displayName(section) }))
            .filter(({ from, to }) => from !== to)
        if (changes.length > 0) editDocument(() => renameSections(tiptapEditor, changes))
    }

    /** Show people chosen from the accounts with their avatar */
    function showAvatars(speakers) {
        const accounts = speakers
            .filter(({ assignedUser }) => assignedUser)
            .map(speaker => ({ name: resolveSpeakerName({}, speaker).name, userId: speaker.assignedUser.id }))
        if (accounts.length > 0 && format !== 'plain') editDocument(() => linkAccounts(tiptapEditor, accounts))
    }

    /** The timer leaves out pauses, so the end cannot be calculated later */
    function markEnd(date = new Date()) {
        endedAt = timeOf(date)
        if (hasFailed.value) showCollected()
        editDocument(() => writeEnd(tiptapEditor, startedAt, line => isPart && !isOnDay(line, date) ? momentOf(date) : timeOf(date)))
    }

    /** Who said what in the open transcript, whoever wrote it */
    function getSections() {
        findCurrentTiptap()
        return tiptapEditor?.state?.doc ? listSections(tiptapEditor) : []
    }

    /** Index in getSections() of the section with the cursor, -1 without */
    function getCurrentSection() {
        findCurrentTiptap()
        return tiptapEditor?.state?.doc ? currentSection(tiptapEditor) : -1
    }

    /** Element on the page for the heading of a section */
    function getSectionElement({ pos }) {
        return tiptapEditor?.view.nodeDOM(pos) ?? null
    }

    /**
     * @param {string} key
     * @param {{name: string, userId: string|null}} person
     * @param {{start: number, end: number, rest: string|undefined}|null} only this section of theirs, or its end, see splitSection()
     * @returns {(() => boolean)|null} takes it back; false if the text was changed since.
     *   null if the document could not be changed
     */
    function namePerson(key, person, only = null) {
        const checked = validateSpeakerName(person.name)
        if (!checked.valid || !checked.sanitized) return null
        const named = { ...person, name: checked.sanitized }
        const borders = segments.filter(({ goesOn }) => goesOn).map(({ startTime }) => Math.floor(startTime))
        return editWithUndo(() => only?.rest ? splitSection(tiptapEditor, named, only) : assignPerson(tiptapEditor, key, named, only, renameInNotes, borders))
    }

    /** @returns {(() => boolean)|null} see namePerson() */
    function editWithUndo(change) {
        findCurrentTiptap()
        const before = tiptapEditor?.state.doc
        // Nothing was changed: what the user meant is not there any more
        if (!editDocument(change) || tiptapEditor.state.doc.eq(before)) return null
        const after = tiptapEditor.state.doc
        return () => {
            findCurrentTiptap()
            return Boolean(tiptapEditor?.state.doc.eq(after) && tiptapEditor.commands.undo())
        }
    }

    /**
     * With the focus alone there is no cursor, and what is typed is lost: the editor has to put it there itself.
     *
     * @param {{fromBeginning?: boolean}} options below title and date, otherwise where the cursor was
     */
    function focusText({ fromBeginning = false } = {}) {
        const element = editorContainer.value?.querySelector('.ProseMirror')
        // Whoever may only read has no cursor, but can go through the text
        element?.focus({ preventScroll: true })
        inDocument(({ state, commands, view }) => {
            if (fromBeginning) commands.setTextSelection(findBeginning(state.doc))
            view.focus()
            if (fromBeginning) commands.scrollIntoView()
        })
    }

    /** From where on somebody else can have said the rest of a section, see listCuts() */
    function getCuts(section) {
        findCurrentTiptap()
        return tiptapEditor?.state?.doc ? listCuts(tiptapEditor, section) : []
    }

    /** What the user selected in the spoken text, or the word at the cursor */
    function getSelectedWord() {
        findCurrentTiptap()
        return tiptapEditor?.state?.doc ? selectedWord(tiptapEditor) : ''
    }

    /** How often a word would be replaced */
    function countSpoken(wrong, right) {
        findCurrentTiptap()
        return tiptapEditor?.state?.doc ? countWord(tiptapEditor, wrong, right) : 0
    }

    /** @returns {(() => boolean)|null} see namePerson() */
    function correctWord(wrong, right) {
        const checked = validateTranscriptText(right)
        if (!checked.valid) return null
        return editWithUndo(() => replaceWord(tiptapEditor, wrong, checked.sanitized))
    }

    /** What has to stand in the file. Without a document that is only what was said here. */
    function getWords() {
        findCurrentTiptap()
        return tiptapEditor ? getContent() : segments.map(({ text }) => text).join('\n\n')
    }

    /** Plain text of the document, including manual edits. @param {string} overview without a document, see notesOnPaper.js */
    function getContent(overview = '') {
        findCurrentTiptap()
        if (tiptapEditor?.getText) {
            const late = tiptapEditor.state?.doc ? textWithOverviewAbove(tiptapEditor.state.doc) : null
            return late ?? tiptapEditor.getText({ blockSeparator: '\n\n' })
        }
        return writeText({ ...collect(), overview })
    }

    /** True while the document holds nothing but the generated header. */
    function isUntouched() {
        findCurrentTiptap()
        return segments.length === 0 && (!tiptapEditor?.getHTML || tiptapEditor.getHTML() === untouchedHtml)
    }

    /** Whether someone changed what was said. Title, date and overview do not count, and neither do names: see listCorrections(). */
    function isEdited() {
        findCurrentTiptap()
        if (!tiptapEditor?.state?.doc) return true // cannot tell
        const words = (texts) => texts.map(({ text }) => text).join(' ').split(/\s+/).filter(Boolean).join(' ')
        const spoken = format === 'plain' ? listSpoken(tiptapEditor.state.doc).filter(({ text }) => !isPart || text.trim()) : listSaid(tiptapEditor.state.doc)
        // What stands above belongs to the user, and is not replaced
        return words(isPart ? spoken.slice(-countPart()) : spoken) !== words(groupSections(segments))
    }

    /**
     * Whom somebody has given a section to, or the end of one, although another voice was recognized.
     *
     * @returns {Array<{from: number, until: number|null, name: string, userId: string|null}>} the name as it stands
     *   above the text; until: null at the end of the transcript
     */
    function listCorrections() {
        const flat = (text) => ` ${text.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? ''} `
        const sections = getSections().map(({ name, userId, start, end, text }) => {
            // The document only knows full seconds, and somebody else may have said something in the same one
            const isPart = (segment) => Math.floor(segment.startTime) >= start && Math.floor(segment.startTime) <= end && flat(text).includes(flat(segment.text))
            const own = segments.find(isPart)
            const recognized = own ?? segments.findLast(({ startTime }) => Math.floor(startTime) <= start)
            const isCorrected = recognized !== undefined && displayName(recognized).replace(/^@/, '') !== name
            return { from: own?.startTime ?? start, name: `${userId === null ? '' : '@'}${name}`, userId, isCorrected }
        })
        return sections.flatMap(({ isCorrected, ...section }, i) => isCorrected ? [{ ...section, until: sections[i + 1]?.from ?? null }] : [])
    }

    /** Replace the text of the leading heading, leaving everything else as is. A tidied dictation has no title, and its first heading is a part of the text. */
    function setTitle(title) {
        findCurrentTiptap()
        headerHtml = headerHtml.replace(`<h1>${escapeHTML(headerTitleText)}</h1>`, () => `<h1>${escapeHTML(title)}</h1>`)
        headerTitleText = title
        const heading = tiptapEditor?.state?.doc.firstChild
        if (heading?.type.name === 'heading' && heading.attrs.level === 1 && heading.textContent !== title) {
            const { tr } = tiptapEditor.state
            tiptapEditor.view.dispatch(tr.insertText(title, 1, 1 + heading.content.size))
        }
    }

    /**
     * Whether this user has the cursor in the text. Then the document must not be closed: what they type next would go nowhere.
     * It does not matter whether the window is in front, they come back and type on. What others change does not count.
     */
    let cameFromText = false
    function followFocus({ target }) {
        if (editorContainer.value?.contains(target)) cameFromText = isText(target)
        else if (target.closest?.('#content-vue')) cameFromText = false
    }
    // Not the frame around it, which gets the focus with a click beside the text
    const isText = (element) => element.closest('.ProseMirror, .text-menubar') !== null
    function isInUse() {
        const active = document.activeElement
        if (!active || active === document.body) return false
        if (editorContainer.value?.contains(active)) return isText(active)
        // Menus and dialogs of the editor open elsewhere on the page
        return cameFromText && active.closest('.v-popper__popper, [role="dialog"], .modal-mask') !== null
    }
    document.addEventListener('focusin', followFocus)

    /**
     * As long as nothing was ever stored or sent, Text has the version -1, and up to 9.0.0 it asks with that: the server writes
     * the file, its database refuses the version (500), and from then on nothing is stored any more (409). So wait for the first
     * one. Without it only the last try asks: then the text stands in the file at least. From 9.0.3 on, Text sends the changes
     * before it stores (`pushChanges`), and never asks with -1.
     */
    async function askToStore(own, isLastTry) {
        const isNew = () => {
            const { syncService, saveService } = findComponent() ?? {}
            return syncService?.version < 0 && !saveService?.pushChanges
        }
        if (isNew()) await waitFor(() => own !== editor.value || !isNew(), VERSION_TIMEOUT_MS)
        if (own === editor.value && (isLastTry || !isNew())) await own?.save?.()
    }

    let saving = null // the latest request to store something
    async function save({ isLastTry = false } = {}) {
        const own = saving = askToStore(editor.value, isLastTry)
        try {
            await own
        } finally {
            if (saving === own) saving = null
        }
    }

    /** What Text shows its own debugging tool, in all versions from NC 34 on: its editor on our page. It is another one after a reload. */
    function findComponent() {
        try {
            return [...window.OCA?.Text?.editorComponents ?? []].find(own => own?.editor && editorContainer.value && isOnPage(own.editor, editorContainer.value))
        } catch {
            return undefined // Nobody has promised it. Another version may have something else there, and closing has to work all the same.
        }
    }

    /**
     * Text keeps a copy of every document in the browser, with a mark (`dirty`) as long as something in it is not stored. If
     * the file is replaced on the server, a copy with this mark is a conflict at the next opening: both texts beside each other,
     * and a button that throws the new one away. Closing the editor stores the document, but leaves the mark (Text 8 and 9).
     * A document can be stored and marked all the same: Text stores what it shows, and counts what it has sent.
     *
     * So this stores until the mark is gone. Never for longer than `ms`: then everything is as it was. Nor if Text cannot store
     * anything: it shows a message for some of these refusals.
     *
     * @param {number} options.calmMs how long there has to be none. 0: the editor is closed right afterwards.
     * @param {() => boolean} options.isWanted false: something else has begun
     * @returns {Promise<boolean>} whether it is gone, true as well if there is nothing to know about it
     */
    let settling = null // only the latest one goes on, otherwise all of them store at once
    async function settle({ ms, calmMs = 0, isWanted = () => true }) {
        const own = editor.value
        const turn = settling = {}
        let refusals = 0
        const end = Date.now() + ms
        const wait = (work) => limited(work, Math.max(0, end - Date.now())).catch(() => {})
        // The mark of an earlier time has to be read first
        await wait(findComponent()?.whenSynced)
        for (let calmSince = null; ;) {
            // Whatever is still on its way must not arrive after the new text
            if (saving) await wait(saving)
            if (!own || own !== editor.value) return false
            if (calmMs && (turn !== settling || !isWanted())) return false
            const component = findComponent()
            // Whoever may only read has nothing to store
            if (!component || !isChangeable()) return true
            if (component.dirty) {
                // The file is another one already, and Text itself stores nothing then either
                if (component.hasSyncCollision || component.hasOutdatedDocument || refusals >= MAX_REFUSALS) return false
                calmSince = null
                if (Date.now() < end) await wait(save().catch(() => { refusals++ }))
                if (own !== editor.value) return false
            }
            if (!component.dirty && !saving) {
                calmSince ??= Date.now()
                if (Date.now() - calmSince >= calmMs) return true
            }
            if (Date.now() >= end) return !component.dirty
            await new Promise(resolve => setTimeout(resolve, calmMs ? SETTLE_CALM_LOOK_MS : SETTLE_LOOK_MS))
        }
    }

    function destroyEditor() {
        opened = {}
        if (editor.value) {
            try {
                editor.value.destroy()
            } catch (err) {
                error('Error destroying editor', err)
            }
            editor.value = null
        }
        isEditorReady.value = false
        hasFailed.value = false
        collectedText.value = ''
        editorContainer.value = null
        headerHtml = ''
        headerTitleText = ''
        segments = []
        tiptapEditor = null
        brokenTiptap = null
        hasWarnedNoTiptap = false
        fallbackHeaderInserted = false
    }

    onBeforeUnmount(() => {
        document.removeEventListener('focusin', followFocus)
        destroyEditor()
    })

    return {
        editor,
        isEditorReady,
        hasFailed,
        collectedText,
        collectOnly,
        /** All that was said, for the file */
        getMarkdown: (overview = '') => writeMarkdown({ ...collect(), overview }),
        listCollected: () => collect().sections,
        getWords,
        begin,
        initEditor,
        beginPart,
        countPart,
        isChangeable,
        insertFinalizedSegment,
        refreshSpeakers,
        getContent,
        showAvatars,
        markEnd,
        getSections,
        getCurrentSection,
        getCuts,
        getSectionElement,
        focusText,
        namePerson,
        inDocument,
        getSelectedWord,
        countSpoken,
        correctWord,
        isUntouched,
        isEdited,
        listCorrections,
        displayName,
        setTitle,
        isInUse,
        save,
        settle,
        destroyEditor,
    }
}
