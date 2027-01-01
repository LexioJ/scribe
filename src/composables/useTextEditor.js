import '../utils/mentions.css'
import { ref, shallowRef, markRaw, onBeforeUnmount } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { debug, warn, error } from '../utils/logger.js'
import { renewBubbles } from '../utils/nameBubbles.js'
import { listSaid, passTasks, renameInNotes } from '../utils/notesDocument.js'
import { readTitle, selectBelow, wouldReachTitle } from '../utils/documentTitle.js'
import { PARAGRAPHS, cutLong, groupSections, joinText } from '../utils/sections.js'
import { appendSection, assignPerson, changeAlone, continueSection, countMentions, countWord, currentSection, dispatch, findBeginning, forgetMention, hasSection, hasTopic, isAccount, linkAccounts, listAccounts, listCuts, listOpenTopics, listOwnBlocks, listSections, listSpoken, mentionPeople, mentionSerializer, parseHeading, personKey, readSpoken, renameSections, replaceWord, selectedWord, splitSection, takeTopicBack, textWithOverviewAbove, timeRange, withoutUndo, writeEnd, writeTopic } from '../utils/transcriptDocument.js'
import { cleanTitle, holdView } from '../utils/agendaDocument.js'
import { Direction, divideAt as divideSpeech, divideSegments, heardIn, LIMIT, passSection, REFUSED, SHARED, stepTopic } from '../utils/topicSteps.js'
import { beginOfPassage, findPlaceAgain, findTopicPlace } from '../utils/topicPlace.js'
import { beginTopic, findNear, isOpen, latestHeading, latestTopic, listTopics, nameOf, NO_CHOICES, readChoices, removeTopic, renameTopic, topicAtCursor } from '../utils/topics.js'
import { askForNews, followOthers, isAlone, needsNews } from '../utils/othersWriting.js'
import { writeDocument } from '../utils/documentMarkdown.js'
import { writeMarkdown, writeText } from '../utils/transcriptText.js'
import { markElement, markSection } from '../utils/showPassage.js'
import { bodyOf } from '../utils/unsentText.js'
import { limited } from '../utils/limited.js'
import { isOnDay, momentOf, timeOf, withRemark } from '../utils/moment.js'
import { validateTranscriptText, validateSpeakerName, sanitizeUserId, escapeHTML } from '../utils/validation.js'
import { tellError } from '../utils/tell.js'
import { waitFor } from '../utils/waitFor.js'

// Generous for slow computers: what is said meanwhile is not lost
const LOAD_TIMEOUT_MS = 45_000
const TIPTAP_TIMEOUT_MS = 10_000
// Text sends its changes after 0.2 s, and only then it knows that they are not stored
const SETTLE_LOOK_MS = 300
const VERSION_TIMEOUT_MS = 3000 // … and gets its first version with the answer
const SETTLE_CALM_LOOK_MS = 1000 // nobody waits for it
const MAX_REFUSALS = 3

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
    let topics = [] // begun during this recording: [{ at, title }]
    let moved = null // the topic somebody has moved last, see moveTopic()
    /**
     * Where a topic has divided what one person says: { start, until, cut, isInside, chosen }, see divideAt() in topicSteps.js. Only as long
     * as the document is open. Without it two sections of this person stay after the topic is gone, and no word is different.
     */
    let divisions = []
    let borders = [] // seconds at which somebody has begun to enter one
    let openSince = [] // the same for the headings nobody has said anything below so far, in their order, whoever has written them
    let segments = [] // [{ speaker, text, startTime, endTime, speakerInfo, pieces?, startsSection? }]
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
    let focusTimer = null
    let ownMentions = 0 // in what was said, made by showAvatars() and not by somebody typing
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
        followOthers(tiptapEditor)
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
        const begins = last && format !== 'plain' && ((listOpen(last).length > 0 && !(openSince[0] > segment.startTime)) || borders.some(at => last.startTime < at && segment.startTime >= at))
        if (begins) {
            // A topic is no change of speaker: a name given to this section by hand still holds
            segment.keepsName = groupSections([...segments, segment]).length === groupSections(segments).length
            segment.startsSection = true
        }
        const pieces = isGone ? [segment] : cutLong(last, segment, format === 'plain' ? PARAGRAPHS : {})
        pieces.forEach(writePiece)
    }

    /**
     * @param {object|undefined} last the last section
     * @param {number} [now] when those that are new were noticed. Without it, whatever comes belongs below them.
     */
    function listOpen(last, now = -Infinity) {
        const open = inDocument(listOpenTopics, last) ?? []
        openSince = open.map((block, i) => openSince[i] ?? now)
        return open
    }
    /** Every second: somebody may type a heading themselves */
    const noticeTopics = (now) => { if (format !== 'plain' && !hasFailed.value) listOpen(groupSections(segments).at(-1), now) }

    /** Whom somebody has given this section to by hand, null if it still has the name of its voice */
    function correctedName({ startTime, endTime, ...section }) {
        const written = getSections().findLast(({ start, end }) => start === Math.floor(startTime) && end === Math.floor(endTime))
        return written && isGiven(written, section) ? { name: written.name, userId: written.userId } : null
    }

    const accountOf = (segment) => segment.speakerInfo?.assignedUser ? sanitizeUserId(segment.speakerInfo.assignedUser.id) || null : null
    /** Whether this section has another name than its voice, or the same one and is somebody else */
    function isGiven(written, segment) {
        if (written.name !== displayName(segment).replace(/^@/, '')) return true
        const account = accountOf(segment)
        // Only the name with "@": nobody knows more than the voice. That reads all headings, so not for everybody.
        if (written.userId === null && account !== null && inDocument(isAccount, written)) return false
        return written.userId !== account
    }

    const flat = (text) => ` ${text.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? ''} `
    /** The document only knows full seconds, and somebody else may have said something in the same one */
    const listHeard = ({ start, end, text }) => segments.filter(segment => Math.floor(segment.startTime) >= start && Math.floor(segment.startTime) <= end && flat(text).includes(flat(segment.text)))
    /** @returns {string|null} the voice of a section, null if that is not certain */
    function voiceOf(section) {
        const heard = listHeard(section)
        const first = heard.filter(({ startTime }) => Math.floor(startTime) === section.start)
        const voices = new Set((first.length ? first : heard).map(({ speaker }) => speaker))
        return voices.size === 1 ? [...voices][0] : null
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
        const heading = format === 'plain' ? null : ((segment.goesOn || segment.keepsName) && correctedName(before.at(-1))) || displayName(segment)

        const written = editDocument(() => {
            if (continues && continueSection(tiptapEditor, before.at(-1), section, segment.text, heading !== null)) return
            // A new section, or the user removed the one this belonged to
            segment.startsSection = true
            const [added] = groupSections([segment])
            if (!added) return
            // Text comes late. What was said before a topic began still belongs above it.
            const open = format === 'plain' ? [] : listOpen(before.at(-1))
            const next = open.findIndex((block, i) => openSince[i] > segment.startTime)
            appendSection(tiptapEditor, added, heading, open[next]?.pos)
            openSince = next < 0 ? [] : openSince.slice(next)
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

    /** What stood in the document when it was given up, with all corrections, see letGo(): { head, body, isEdited, corrections, topic } */
    let given = null
    /** What the document would contain, with everything that was said */
    function collect({ hasTopics = true } = {}) {
        const waiting = hasTopics ? topics.map(({ at, title }) => ({ at, title })) : []
        const takeUntil = (time) => waiting.splice(0, waiting.filter(({ at }) => at <= time).length).map(({ title }) => title)
        return {
            head: given?.head,
            before: given?.body,
            title: headerTitleText,
            moment: withRemark(`${beganAt}${endedAt && ` – ${endedAt}`}`, remark),
            sections: groupSections(segments).map(({ speaker, speakerInfo, startTime, endTime, text }) => ({
                topics: takeUntil(startTime),
                name: format === 'plain' ? null : resolveSpeakerName({ speaker }, speakerInfo).name,
                userId: speakerInfo?.assignedUser ? sanitizeUserId(speakerInfo.assignedUser.id) || null : null,
                startTime,
                endTime,
                text,
            })),
            topics: takeUntil(Infinity),
        }
    }
    const showCollected = () => { collectedText.value = writeText(collect()) }

    /**
     * Give up on a document that works, because Text cannot store it any more: after signing in again it would put its old copy
     * and the new one together, and a part would stand there twice. So Scribe goes on by itself.
     */
    function letGo() {
        findCurrentTiptap()
        try {
            if (tiptapEditor) {
                const whole = writeDocument(tiptapEditor.state.doc)
                const topic = getLatestTopic()
                given = isPart
                    // Everything above belongs to the user, also title and day
                    ? { head: whole, body: '', isEdited: true, corrections: [], topic }
                    : { body: bodyOf(whole), isEdited: isEdited(), corrections: listCorrections(), topic }
                segments = []
                // They stand in what is kept
                topics = []
            }
        } catch (err) {
            warn('Corrections in the document may be missing', err)
        }
        collectOnly()
    }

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
        ownMentions = 0
        editorContainer.value = container
        segments = []
        given = null
        topics = []
        borders = []
        openSince = []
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
            followOthers(tiptapEditor)
            watchCollisions()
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
            clearTimeout(focusTimer)
            focusTimer = setTimeout(() => document.body.focus(), 50)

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
        moved = null
        divisions = []
        topics = []
        borders = []
        openSince = []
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
            pieces: segment.pieces,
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
            .map(change => before.some(other => other.speaker !== change.section.speaker && displayName(other) === change.from)
                ? { ...change, isTheirs: (found) => [null, change.section.speaker].includes(voiceOf(found)) }
                : change)
        if (changes.length > 0) editDocument(() => renameSections(tiptapEditor, changes))
    }

    /** Everybody who takes part, once. Two of them may have the same name. @param {Array<{name: string, assignedUser: object|null}>} speakers */
    function listParticipants(speakers) {
        const all = speakers.map(speaker => ({ name: resolveSpeakerName({}, speaker).name.replace(/^@+/, ''), userId: speaker.assignedUser?.id ?? null }))
        return [...new Map(all.map(person => [personKey(person), person])).values()]
    }

    /**
     * Show people chosen from the accounts with their avatar: above what they say, and where somebody speaks to them by name.
     *
     * @param {Array} speakers
     * @param {Array} everybody who takes part, also those who have said nothing
     */
    function showAvatars(speakers, everybody = speakers) {
        if (format === 'plain') return
        const accounts = listParticipants(speakers).filter(({ userId }) => userId !== null)
        // Two of them may have the same name
        const whose = (section) => speakers.find(({ id }) => id === voiceOf(section))?.assignedUser?.id ?? null
        if (accounts.length > 0) editDocument(() => linkAccounts(tiptapEditor, accounts, whose))
        const people = listParticipants(everybody)
        // A call may go on in a document that has its mentions already, and somebody may have taken some of them away
        if (segments.length && people.some(({ userId }) => userId !== null)) editDocument(() => { ownMentions = mentionPeople(tiptapEditor, people, Math.floor(segments[0].startTime)) })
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
     * @param {boolean} isOver nothing more is being written
     * @param {boolean} isShared see assignPerson()
     * @returns {(() => boolean)|null} takes it back; false if the text was changed since.
     *   null if the document could not be changed
     */
    function namePerson(key, person, only = null, isOver = false, isShared = false) {
        const checked = validateSpeakerName(person.name)
        if (!checked.valid || !checked.sanitized) return null
        const named = { ...person, name: checked.sanitized }
        const borders = segments.filter(({ goesOn }) => goesOn).map(({ startTime }) => Math.floor(startTime))
        return editWithUndo(() => only?.rest ? splitSection(tiptapEditor, named, only) : assignPerson(tiptapEditor, key, named, only, renameInNotes, borders, isOver, passTasks, isShared))
    }

    /** The title in the document, see useDocumentTitle(). undefined: there is no editor yet */
    const getTitle = () => inDocument(({ state, view }) => {
        const found = readTitle(state.doc)
        return found && { title: found.title, isInUse: Boolean(view.hasFocus?.()) && state.selection.from < found.end }
    })
    /**
     * The title is out of sight, and nobody shall change what they do not see. So everything somebody marks begins below it,
     * also with ⌘A, and the cursor never stands in it.
     *
     * @param {Event} [event] a key, or another way to change the text
     * @returns {boolean} true: it would take the title away from below
     */
    const keepOutOfTitle = event => inDocument(({ state, view }) => {
        const end = readTitle(state.doc)?.end
        if (end === undefined) return false
        const wanted = selectBelow(state, end)
        if (wanted) view.dispatch(state.tr.setSelection(wanted))
        return Boolean(event) && wouldReachTitle(view.state ?? state, end, event)
    }) ?? false

    /**
     * Somebody with an account in the text, see listAccounts()
     *
     * @param {HTMLElement} [element] of the mention on the page. Without it: right beside the cursor, which never stands in a mention
     * @returns {object|null} with `element`
     */
    function getMention(element = null) {
        findCurrentTiptap()
        const { state, view } = tiptapEditor ?? {}
        if (!state?.doc) return null
        const { from, empty } = state.selection
        const all = listAccounts(state.doc)
        // The one in front of it counts first: people go on reading behind a name
        const found = element
            ? all.find(({ pos }) => view.nodeDOM(pos)?.contains?.(element))
            : empty ? all.find(({ pos }) => pos + 1 === from) ?? all.find(({ pos }) => pos === from) : null
        const node = found && view.nodeDOM(found.pos)
        return node ? { ...found, element: node } : null
    }

    /** Where somebody speaks or is spoken to. The overview is something else. */
    const listPlaces = (userId) => tiptapEditor?.state?.doc ? listAccounts(tiptapEditor.state.doc).filter(place => place.userId === userId && (place.isHeading || place.isSaid)) : []

    /** The next one behind a place, and after the last one the first. The cursor goes along, so that it goes on from there with the keys. */
    function showNextPlace(userId, from) {
        const places = listPlaces(userId)
        const next = places.find(({ pos }) => pos > from) ?? places[0]
        const element = next && tiptapEditor.view.nodeDOM(next.pos)
        if (!element) return false
        const paragraph = element.closest('p') ?? element
        paragraph.scrollIntoView?.({ block: 'center' })
        next.isHeading ? markSection(paragraph) : markElement(paragraph)
        if (editorContainer.value?.contains(document.activeElement)) tiptapEditor.commands.setTextSelection(next.pos + 1)
        return true
    }

    /** @returns {(() => boolean)|null} see namePerson() */
    const forget = (pos) => editWithUndo(() => forgetMention(tiptapEditor, pos))

    const getTopics = () => {
        findCurrentTiptap()
        return tiptapEditor?.state?.doc ? listTopics(tiptapEditor) : []
    }

    /** @returns {object} see readChoices(). None if the document was given up: its topics do not stand there. */
    const getTopicChoices = (pos) => (!hasFailed.value && inDocument(readChoices, pos)) || NO_CHOICES

    /** Somebody has begun to enter a topic. Whatever is said from this second on begins a section, so that its heading can stand there. */
    const divideAt = (at) => { borders.push(at) }

    /**
     * It begins at this second, however long somebody has typed.
     *
     * @returns {(() => boolean)|null} takes it back, false if that is not possible any more. null: it could not be written
     */
    function insertTopic(at, title) {
        const topic = { at, title: cleanTitle(title) }
        if (hasFailed.value) {
            topics = [...topics, topic]
            showCollected()
        } else {
            findCurrentTiptap()
            if (!tiptapEditor) return null
            const after = groupSections(segments).filter(({ startTime }) => startTime >= at)
            noticeTopics(at)
            if (!editDocument(() => holdView(tiptapEditor, () => writeTopic(tiptapEditor, topic.title, after)))) return null
            // Without its connection, Text may drop it without a word
            if (!inDocument(hasTopic, topic.title)) return null
            topics = [...topics, topic]
            noticeTopics(at)
        }
        return () => {
            const isThere = topics.includes(topic)
            topics = topics.filter(other => other !== topic)
            // What it divides becomes one section again
            if (isThere && !hasFailed.value && moved?.divided && moved.title === topic.title) moveTopic({ own: topic.title }, Direction.OUT)
            if (!hasFailed.value) return isThere && inDocument(editor => holdView(editor, () => takeTopicBack(editor, topic.title))) === true
            showCollected()
            return isThere
        }
    }

    /** Somebody else has the document open, maybe only to read it, or nobody can tell */
    const isOpenElsewhere = () => inDocument(isAlone) !== true

    /**
     * A topic that is told later than it began: by the Agenda Bot, or by somebody who helps with a call. What was said since then may stand
     * in a section that had begun before, and then this one is divided. Not while others have the document open: whoever presses Enter there in
     * that moment would have the words twice, see notes-tests/callTopic.sh. Then the topic begins with the nearest section.
     *
     * @param {{canDivide?: boolean, isBot?: boolean, isIt?: (title: string) => boolean}} options isIt: which titles mean the same topic
     * @returns {{isThere: boolean, title: string, takeBack: () => boolean}|null} null: it could not be written. isThere: somebody was faster
     */
    function putTopic(at, title, { canDivide = !isOpenElsewhere(), isBot = false, isIt = other => nameOf({ title: other }) === nameOf({ title }) } = {}) {
        findCurrentTiptap()
        if (!tiptapEditor || !tiptapEditor.isEditable) return null
        const there = inDocument(findNear, at, isIt, isBot)
        if (there) return { isThere: true, title: there.own, takeBack: () => false }
        const own = cleanTitle(title)
        const sections = groupSections(segments)
        // Before the page was loaded anew somebody else has written them, or this browser in another life
        if (at < (segments[0]?.startTime ?? Infinity)) {
            const written = getSections().map(({ start, end }) => ({ startTime: start, endTime: end }))
            return putAbove(at, own, nearestBorder(at, written))
        }
        const section = sections.find(({ startTime, endTime }) => startTime < at && endTime > at)
        if (section) {
            const divided = canDivide && divideForTopic(section, at, own)
            if (divided) return divided
            if (segments.some(({ startTime }) => startTime >= at && startTime <= section.endTime)) return putAbove(at, own, nearestBorder(at, sections))
        }
        const takeBack = insertTopic(at, own)
        return takeBack && { isThere: false, title: own, takeBack }
    }

    /** The sections from the one on with which the topic begins: the one that is running at this moment, or the next one */
    function nearestBorder(at, sections) {
        const next = sections.findIndex(({ startTime }) => startTime >= Math.floor(at))
        const from = next < 0 ? sections.length : next
        const running = sections[from - 1]
        const isCloser = running && running.endTime > at && at - running.startTime < running.endTime - at
        return sections.slice(isCloser ? from - 1 : from)
    }
    function putAbove(at, title, after) {
        const begins = after[0]?.startTime ?? at
        noticeTopics(at)
        if (!editDocument(() => holdView(tiptapEditor, () => writeTopic(tiptapEditor, title, after))) || !inDocument(hasTopic, title)) return null
        const topic = { at: begins, title }
        topics = [...topics, topic]
        noticeTopics(begins)
        return { isThere: false, title, takeBack: () => takeOut(topic) }
    }
    function takeOut(topic) {
        const isThere = topics.includes(topic)
        topics = topics.filter(other => other !== topic)
        return isThere && inDocument(editor => holdView(editor, () => takeTopicBack(editor, topic.title))) === true
    }
    function divideForTopic(section, at, title) {
        const own = segments.filter(({ startTime, endTime }) => startTime >= section.startTime && endTime <= section.endTime)
        const before = groupSections(own.filter(({ startTime }) => startTime < at))[0]?.text
        if (!before || !section.text.startsWith(before) || before.length >= section.text.trimEnd().length) return null
        const rest = section.text.slice(before.length).trim()
        const place = inDocument(findPlaceAgain, { section: { start: Math.floor(section.startTime) }, isBegin: false, pos: 0, rest })
        // Somebody has corrected what was said there
        if (!place || place.isBegin || place.rest !== rest) return null
        const step = inDocument(divideSpeech, place, title, heardIn(segments))
        if (!step || typeof step === 'string') return null
        const { doc } = tiptapEditor.state
        if (!editDocument(() => holdView(tiptapEditor, () => step.write(tr => dispatch(tiptapEditor, tr)))) || tiptapEditor.state.doc.eq(doc)) return null
        segments = divideSegments(segments, step)
        const topic = { at: step.begins, title, divided: step.divided }
        topics = [...topics, topic]
        return { isThere: false, title, takeBack: () => takeOut(topic) }
    }

    /** Before a paragraph is written anew: what others have typed in it has to be known. Nobody waits who is alone. */
    async function hearOthers() {
        findCurrentTiptap()
        if (tiptapEditor && inDocument(needsNews)) await inDocument(askForNews)
    }

    /**
     * A topic begins one sentence earlier or later, see topicSteps.js. As long as something is being written, never further down than it was.
     *
     * @param {{own: string, pos?: number, start?: number}} topic without a place, the last one with this title is meant
     * @param {string} direction see Direction
     * @param {{isOver?: boolean}} options isOver: nothing more is being written, and the user can undo it in the text as well
     * @returns {{canGoBack: boolean, begins: number|null, quote: string, takeBack: (() => boolean)|null}|string} LIMIT, BUSY or REFUSED if
     *   nothing has changed. begins: null as long as nobody has said anything below it. quote: with what it begins now.
     */
    function moveTopic(topic, direction, { isOver = false } = {}) {
        findCurrentTiptap()
        if (hasFailed.value || !tiptapEditor) return REFUSED
        if (isOver && isOpenElsewhere()) return passOver(topic, direction)
        const begun = topics.findLast(({ title }) => title === topic.own)
        const before = { segments, divisions, moved: lastMove(topic, isOver) }
        // Whatever is still being said comes below what people are talking about
        if (direction === Direction.LATER && !isOver && !before.moved.steps) return LIMIT
        const step = inDocument(stepTopic, topic, direction, { ...heardIn(segments), divided: before.moved.divided, words: before.moved.words, isOver }) ?? REFUSED
        if (typeof step === 'string') return step
        const { doc } = tiptapEditor.state
        const change = () => holdView(tiptapEditor, () => isOver ? changeAlone(tiptapEditor, () => step.write(tr => tiptapEditor.view.dispatch(tr))) : step.write(tr => dispatch(tiptapEditor, tr)))
        const undo = isOver ? editWithUndo(change) : editDocument(change) || null
        // Without its connection, Text may drop it without a word
        if (!undo || tiptapEditor.state.doc.eq(doc)) return REFUSED
        segments = divideSegments(segments, step)
        if (isOver) {
            const old = before.moved.divided
            const others = divisions.filter(other => other !== old).map(other => old && other.start === old.cut ? { ...other, start: step.divided?.cut ?? old.start } : other)
            divisions = step.divided ? addDivision(others, step.divided) : others
        }
        // In the middle of a speech the time is only guessed, and there the timeline is right
        const now = isOver ? getTopics().filter(({ own }) => own === topic.own) : []
        const stands = now.find(({ pos }) => tiptapEditor.state.doc.nodeAt(pos) === step.heading) ?? now.toSorted((a, b) => Math.abs(a.start - step.begins) - Math.abs(b.start - step.begins))[0]
        moved = { ...before.moved, divided: step.divided, words: step.words, begins: stands?.start ?? step.begins, steps: Math.max(0, before.moved.steps + (direction === Direction.EARLIER ? 1 : -1)) }
        // Nobody has said anything below it any more: whatever is late still goes by the moment in which it was begun
        if (begun) begun.at = step.begins ?? moved.at
        if (!isOver) noticeTopics(moved.at ?? -Infinity)
        const takeBack = undo && isOver ? () => {
            if (!undo()) return false
            ;({ segments, moved, divisions } = before)
            return true
        } : null
        return { canGoBack: moved.steps > 0, begins: moved.begins, pos: stands?.pos ?? null, quote: step.quote, takeBack }
    }

    /**
     * In a finished transcript while others have it open: whole passages, as in Talk. What they type right now is in no paragraph that is
     * written anew then, also if this browser does not know of it yet, or they only learn of the step later.
     */
    function passOver(topic, direction) {
        const step = inDocument(passSection, topic.own, direction, null, { pos: topic.pos, isOver: true }) ?? REFUSED
        if (typeof step === 'string') return step
        const undo = editWithUndo(() => holdView(tiptapEditor, () => changeAlone(tiptapEditor, () => step.write(tr => tiptapEditor.view.dispatch(tr)))))
        if (!undo) return REFUSED
        const before = moved
        moved = null
        const stands = getTopics().filter(({ own }) => own === topic.own).toSorted((a, b) => Math.abs(a.start - step.begins) - Math.abs(b.start - step.begins))[0]
        return {
            canGoBack: false, begins: stands?.start ?? step.begins, pos: stands?.pos ?? null, quote: step.quote,
            takeBack() {
                if (!undo()) return false
                moved = before
                return true
            },
        }
    }

    /** What is known about this topic from the last step, or from the word somebody has chosen for it, see addTopicAt() */
    function lastMove(topic, isOver) {
        if (moved?.title === topic.own && (topic.start === undefined || topic.start === moved.begins)) return moved
        const begun = topics.findLast(({ title }) => title === topic.own)
        return { title: topic.own, steps: 0, divided: (isOver ? divisions.find(({ cut }) => cut === topic.start) : begun?.divided) ?? null, words: null, at: begun?.at ?? null }
    }

    /** @param {object} topic see listTopics(). @returns {{earlier: boolean, later: boolean, isPassage: boolean}} whether it can go further in a finished transcript, and if a step is a whole passage */
    function getTopicReach(topic) {
        findCurrentTiptap()
        const isPassage = isOpenElsewhere()
        const { divided, words } = lastMove(topic, true)
        const look = direction => isPassage ? inDocument(passSection, topic.own, direction, null, { pos: topic.pos, isOver: true }) : inDocument(stepTopic, topic, direction, { ...heardIn(segments), divided, words, isOver: true })
        const can = direction => !hasFailed.value && (look(direction) ?? LIMIT) !== LIMIT
        return { earlier: can(Direction.EARLIER), later: can(Direction.LATER), isPassage }
    }

    /** The same over a whole section, while others have the document open, see passSection() */
    function passTopic(own, direction) {
        findCurrentTiptap()
        if (hasFailed.value || !tiptapEditor) return REFUSED
        const begun = topics.findLast(({ title }) => title === own)
        const last = moved?.title === own ? moved : { title: own, steps: 0, at: begun?.at ?? null }
        if (direction === Direction.LATER && !last.steps) return LIMIT
        const step = inDocument(passSection, own, direction, last.at) ?? REFUSED
        if (typeof step === 'string') return step
        const { doc } = tiptapEditor.state
        // What is said from now on does not go on in the section above which the topic stands now, so that the way back is the same
        if (last.at !== null && !borders.includes(last.at)) divideAt(last.at)
        if (!editDocument(() => holdView(tiptapEditor, () => step.write(tr => dispatch(tiptapEditor, tr)))) || tiptapEditor.state.doc.eq(doc)) return REFUSED
        moved = { ...last, divided: null, begins: step.begins, steps: Math.max(0, last.steps + (direction === Direction.EARLIER ? 1 : -1)) }
        if (begun) begun.at = step.begins ?? last.at
        noticeTopics(last.at ?? -Infinity)
        return { canGoBack: moved.steps > 0, begins: step.begins, quote: step.quote }
    }

    /** What people are talking about, as it stands in the text. null: nobody has said it */
    const getLatestTopic = () => hasFailed.value ? topics.at(-1)?.title ?? given?.topic ?? null : inDocument(latestTopic) ?? null

    /** Nobody has said or written anything below it, as far as is known. @returns {boolean} false if it has another title by now */
    const isOpenTopic = (title) => inDocument(isOpen, groupSections(segments).at(-1), title) ?? false
    const hasHeard = (from, until) => segments.some(({ startTime, endTime }) => endTime > from && startTime < until) || getSections().some(({ start, end }) => end > from && start < until)

    /** The last topic with this title, or whatever people are talking about, gets another title, or none. @returns {boolean} false if it is not there any more */
    function changeLatest(title, own = null) {
        const topic = inDocument(latestHeading, own)
        return Boolean(topic && changeTopic(title === null ? 'remove' : 'rename', topic, title))
    }

    /**
     * @param {'rename'|'remove'|'begin'} what
     * @param {object} place a topic, or the section with which one shall begin
     * @param {string} title
     * @returns {(() => boolean)|null} see namePerson()
     */
    function changeTopic(what, place, title) {
        const joined = what === 'remove' ? joinAgain(place) : null
        if (joined) return joined
        return editWithUndo(() => ({ rename: renameTopic, remove: removeTopic, begin: beginTopic })[what](tiptapEditor, place, title))
    }

    /** What was divided further down begins with the new border now */
    const addDivision = (all, added) => [...all.map(other => other.start === added.start && other.cut >= added.cut ? { ...other, start: added.cut } : other), added]

    /** The topic goes, and with it the border it has made */
    function joinAgain(topic) {
        findCurrentTiptap()
        // Joining writes their paragraph anew, and what others have typed there may not have arrived yet. Then only the heading goes.
        if (!tiptapEditor || topic.isAbout || isOpenElsewhere()) return null
        let divided, step
        // Two may have been made within the same second
        for (divided of divisions.filter(({ cut }) => cut === topic.start)) {
            step = inDocument(stepTopic, topic, Direction.GONE, { ...heardIn(segments), divided })
            if (step && typeof step !== 'string') break
        }
        if (!step || typeof step === 'string') return null
        const before = { segments, divisions }
        const undo = editWithUndo(() => holdView(tiptapEditor, () => changeAlone(tiptapEditor, () => step.write(tr => tiptapEditor.view.dispatch(tr)))))
        if (!undo) return null
        segments = divideSegments(segments, step)
        // What stands below it may have been divided as well, and begins with the whole one now
        divisions = divisions.filter(other => other !== divided).map(other => other.start === divided.cut ? { ...other, start: divided.start } : other)
        return () => {
            if (!undo()) return false
            ;({ segments, divisions } = before)
            return true
        }
    }

    /**
     * The place of the cursor, or of what is marked, see findTopicPlace(). While others have the document open it is the beginning of that
     * passage, because nothing is divided then, see beginOfPassage(). null: a topic cannot begin there
     */
    const getTopicPlace = () => {
        findCurrentTiptap()
        const place = hasFailed.value ? null : inDocument(findTopicPlace) ?? null
        return place && !place.isBegin && isOpenElsewhere() ? inDocument(beginOfPassage, place) : place
    }
    /** @returns {object|null} the topic in whose heading the cursor stands, see listTopics() */
    const getTopicAtCursor = () => {
        findCurrentTiptap()
        return hasFailed.value ? null : inDocument(topicAtCursor) ?? null
    }
    /** The cursor goes into the heading of a topic that has moved */
    const toTopic = ({ pos }) => inDocument(({ state, commands }) => {
        const heading = state.doc.nodeAt(pos)
        if (heading?.isTextblock) commands.setTextSelection(pos + 1 + heading.content.size)
    })
    /** Where a heading was, the cursor is left in front of the next name, and whoever goes on typing would change that. So it goes to what was said. */
    const toSpoken = () => inDocument((editor) => {
        const { doc, selection: { from } } = editor.state
        const own = listOwnBlocks(doc)
        const isSpoken = ({ text, node, isTextblock }) => isTextblock && node.type.name !== 'heading' && text.trim() && !parseHeading(text)
        const next = own.find(block => block.pos + block.node.nodeSize > from)
        if (next && isSpoken(next)) return
        const spoken = own.find(block => block.pos >= (next?.pos ?? 0) && isSpoken(block))
        if (spoken) editor.commands.setTextSelection(spoken.pos + 1)
    })
    /** @returns {{top: number, bottom: number, left: number, element: HTMLElement}|null} where the first letter of a place stands in the window, and its paragraph */
    const getPlaceRect = ({ pos, at }) => inDocument(({ state, view }) => {
        const node = state.doc.nodeAt(pos)
        if (!node?.isTextblock) return null
        const { top, bottom, left } = view.coordsAtPos(pos + 1 + readSpoken(node).places[at])
        return { top, bottom, left, element: view.nodeDOM(pos) }
    }) ?? null

    /**
     * A topic begins exactly at a place somebody has chosen, see divideAt() in topicSteps.js. What others are typing in this very paragraph
     * would be lost if it is divided, and Text only asks its server every few seconds: so it has to ask first.
     *
     * @param {object} place see getTopicPlace()
     * @param {string} title
     * @returns {Promise<{takeBack: () => boolean, start: number}|string>} BUSY, LIMIT, REFUSED or SHARED if nothing has changed
     */
    async function addTopicAt(place, title) {
        findCurrentTiptap()
        if (!place.isBegin) await hearOthers()
        findCurrentTiptap()
        // They have come since the form was opened, and it has said something else
        if (!place.isBegin && isOpenElsewhere()) return SHARED
        const now = tiptapEditor && inDocument(findPlaceAgain, place)
        if (!now) return REFUSED
        if (now.isBegin) {
            const takeBack = changeTopic('begin', now.section, title)
            return takeBack ? { takeBack, start: now.section.start } : REFUSED
        }
        const step = inDocument(divideSpeech, now, title, heardIn(segments)) ?? REFUSED
        if (typeof step === 'string') return step
        const before = { segments, divisions }
        const undo = editWithUndo(() => holdView(tiptapEditor, () => changeAlone(tiptapEditor, () => step.write(tr => tiptapEditor.view.dispatch(tr)))))
        if (!undo) return REFUSED
        segments = divideSegments(segments, step)
        divisions = addDivision(divisions, step.divided)
        // The cursor was left in front of the next name, and whoever goes on typing would change that
        inDocument(editor => toBeginOf(editor, step.begins, step.rest))
        return {
            start: step.begins,
            takeBack() {
                if (!undo()) return false
                ;({ segments, divisions } = before)
                return true
            },
        }
    }

    function toBeginOf(editor, start, rest) {
        const own = listSections(editor).findLast(section => section.start === start && section.text.startsWith(rest.slice(0, 20)))
        const heading = own && editor.state.doc.nodeAt(own.pos)
        if (heading) editor.commands.setTextSelection(own.pos + heading.nodeSize + 1)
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

    /** @param {Range} range on the page, see SearchLine. The cursor stands in front of it: with the words selected, the next letter would replace them. */
    function placeCursor(range) {
        inDocument(({ commands, view }) => {
            commands.setTextSelection(view.posAtDOM(range.startContainer, range.startOffset))
            view.focus()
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
        return tiptapEditor ? getContent() : [...segments.map(({ text }) => text), ...topics.map(({ title }) => title)].join('\n\n')
    }

    /** Plain text of the document, including manual edits. @param {string} overview without a document, see notesOnPaper.js */
    function getContent(overview = '', options = {}) {
        findCurrentTiptap()
        if (tiptapEditor?.getText) {
            const late = tiptapEditor.state?.doc ? textWithOverviewAbove(tiptapEditor.state.doc) : null
            return late ?? tiptapEditor.getText({ blockSeparator: '\n\n', ...(tiptapEditor.state?.doc && { textSerializers: { mention: mentionSerializer(tiptapEditor.state.doc) } }) })
        }
        return writeText({ ...collect(options), overview })
    }

    /** True while the document holds nothing but the generated header. */
    function isUntouched() {
        findCurrentTiptap()
        return segments.length === 0 && topics.length === 0 && !given && (!tiptapEditor?.getHTML || tiptapEditor.getHTML() === untouchedHtml)
    }

    /** Whether someone changed what was said. Title, date and overview do not count, and neither do names: see listCorrections(). */
    function isEdited() {
        // If it only stands in the file, nobody can have changed it, but maybe before
        if (hasFailed.value) return given?.isEdited ?? false
        findCurrentTiptap()
        if (!tiptapEditor?.state?.doc) return true // cannot tell
        // Somebody has made one with "@"
        if (countMentions(tiptapEditor.state.doc) > ownMentions) return true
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
        if (given) return given.corrections
        const sections = getSections().map((section) => {
            const { name, userId, start } = section
            const [own] = listHeard(section)
            const recognized = own ?? segments.findLast(({ startTime }) => Math.floor(startTime) <= start)
            const isCorrected = recognized !== undefined && isGiven(section, recognized)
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
            // Not with undo in the text: the field and the name of the file would keep the new one, and nobody would see it
            dispatch(tiptapEditor, tr.insertText(title, 1, 1 + heading.content.size))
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
     *
     * @returns {Promise<boolean>} false: there is no version yet, so nothing was asked for
     */
    async function askToStore(own, isLastTry) {
        const isNew = () => {
            const { syncService, saveService } = findComponent() ?? {}
            return syncService?.version < 0 && !saveService?.pushChanges
        }
        if (isNew()) await waitFor(() => own !== editor.value || !isNew(), VERSION_TIMEOUT_MS)
        if (own !== editor.value) return true
        if (!isLastTry && isNew()) return false
        await own?.save?.()
        return true
    }

    /** Text has refused to store the document, because the file is another one than it knows */
    const collisions = ref(0)
    const watchedServices = new WeakSet()
    function watchCollisions() {
        try {
            const { saveService } = findComponent() ?? {}
            if (!saveService?.bus?.on || watchedServices.has(saveService)) return
            watchedServices.add(saveService)
            saveService.bus.on('error', ({ data } = {}) => { if (data && 'outsideChange' in data) collisions.value++ })
        } catch (err) {
            debug('Nobody will tell if Text cannot store the document', err)
        }
    }
    /** When Text has stored the document last, whoever has asked for it, in seconds. undefined: nobody can tell */
    const savedAt = () => findComponent()?.document?.lastSavedVersionTime
    /** What stands here takes the place of the file, whatever it has. As “Keep my local changes” in Text itself, see isOlderState(). */
    const forceSave = async () => { await findComponent()?.saveService?.forceSave?.() }

    let saving = null // the latest request to store something
    /**
     * @param {boolean} options.isGentle as Text itself does it while people type: not while anybody else is storing the document, and
     *   not within ten seconds after the last time. What a page asks for otherwise knows no such lock in Text 8, and if two pages do
     *   that at once, nothing can be stored any more.
     * @returns {Promise<boolean>} false: it was too early to ask for it, see askToStore()
     */
    async function save({ isLastTry = false, isGentle = false } = {}) {
        watchCollisions()
        const { saveService } = isGentle ? findComponent() ?? {} : {}
        const own = saving = saveService?.save && saveService.forceSave ? saveService.save({ manualSave: false }) : askToStore(editor.value, isLastTry)
        try {
            return await own !== false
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
        clearTimeout(focusTimer)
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
        given = null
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
        collisions, savedAt, forceSave,
        editor,
        isEditorReady,
        hasFailed,
        collectedText,
        collectOnly,
        letGo,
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
        listParticipants,
        showAvatars,
        markEnd,
        getSections,
        getCurrentSection,
        getCuts,
        getSectionElement,
        focusText,
        placeCursor,
        namePerson,
        getTitle,
        keepOutOfTitle,
        getMention,
        countPlaces: userId => listPlaces(userId).length,
        showNextPlace,
        forgetMention: forget,
        getTopics,
        getTopicChoices,
        changeTopic,
        getTopicPlace,
        getTopicReach,
        getTopicAtCursor,
        toTopic,
        toSpoken,
        getPlaceRect,
        addTopicAt,
        hearOthers,
        isOpenElsewhere,
        moveTopic,
        passTopic,
        divideAt,
        noticeTopics,
        insertTopic,
        putTopic,
        isOpenTopic,
        hasHeard,
        changeLatest,
        getLatestTopic,
        inDocument,
        getSelectedWord,
        countSpoken,
        correctWord,
        isUntouched,
        isEdited,
        listCorrections,
        displayName,
        voiceOf,
        setTitle,
        isInUse,
        save,
        settle,
        destroyEditor,
    }
}
