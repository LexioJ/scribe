<template>
    <NcContent app-name="scribe">
        <TranscriptList
            :files="files.files.value"
            :current-id="session.state.value === 'done' ? session.file.value?.fileId : null"
            :is-loading="files.isLoading.value"
            :has-failed="listFailed"
            :is-locked="session.isBusy.value"
            @new="leave"
            @open="openTranscript"
            @remove="removeTranscript"
            @retry="loadFiles" />

        <NcAppContent>
            <!-- Always there: a screen reader only reads what changes, not what appears together with its text -->
            <p class="hidden-visually" role="status">{{ announcement }}</p>
            <NcLoadingIcon v-if="isFollowingLink" class="opening" :size="44" :name="t('scribe', 'The transcript is being opened …')" />
            <StartView
                v-else-if="session.state.value === 'idle'"
                :can-import="config.improvesTranscripts"
                :improves="improves"
                @start="requestStart"
                @import="isImporting = true" />

            <ProblemView
                v-else-if="session.state.value === 'failed'"
                :problem="session.problem.value"
                @retry="retry"
                @back="session.giveUp" />

            <!-- One layout for all other states: the editor must stay mounted
                 from the first word to the finished transcript -->
            <div v-show="showsWorkspace" ref="workspace" role="group" :aria-label="workspaceLabel" class="workspace" :class="{ 'workspace--finished': session.state.value === 'done' }" tabindex="-1">
                <!-- Only in sight for whoever gets here with the keyboard: otherwise the whole toolbar of the text lies in between -->
                <button v-if="session.state.value === 'done' && session.file.value && !session.hasOnlyText.value" type="button" class="workspace__skip" @click="session.focusText({ fromBeginning: true })">{{ t('scribe', 'Skip to the text') }}</button>
                <RecordingBar
                    v-if="session.isBusy.value"
                    :state="session.state.value"
                    :step="session.step.value"
                    :time="session.time.value"
                    :is-too-quiet="session.isTooQuiet.value"
                    :hearing="session.hearing.value"
                    :meter="hasMicrophone ? session.meter : null"
                    :is-server-away="session.isServerAway.value"
                    :has-only-text="session.hasOnlyText.value"
                    @pause="session.pause"
                    @resume="session.resume"
                    @stop="finish" />
                <ResultHeader
                    v-else-if="session.state.value === 'done'"
                    :key="session.file.value?.fileId"
                    :title="session.title.value"
                    :file="session.file.value"
                    :audio-file="session.audioFile.value"
                    :audio-failed="session.audioFailed.value"
                    :is-text-incomplete="session.isTextIncomplete.value"
                    :is-text-unsaved="session.isTextUnsaved.value"
                    :has-only-text="session.hasOnlyText.value"
                    @save="saveAgain"
                    :folder="folder"
                    :is-new="session.purpose.value !== null"
                    @rename="rename"
                    :is-dictation="improvement.isImport.value ? false : session.isDictation.value"
                    @minutes="openMinutes"
                    @go-on="goOn"
                    :can-correct="improvement.state.value !== 'working'"
                    :has-people="hasPeople"
                    :can-share="config.canShare"
                    @share="share(session.file.value, session.title.value)"
                    @correct="selectedWord = session.getSelectedWord()"
                    @person="sectionPerson.open()"
                    @copy="copy"
                    @new="leave" />

                <ImprovementNote
                    v-if="session.state.value === 'done'"
                    :state="improvement.state.value"
                    :is-import="improvement.isImport.value"
                    :other-file="improvedFile"
                    @dismiss="improvement.dismiss"
                    @open="openTranscript" />

                <TranscriptOverview
                    v-if="session.state.value === 'done' && session.file.value"
                    :key="session.file.value.fileId"
                    :document="editorContainer"
                    :get-sections="session.getSections"
                    :get-element="session.getSectionElement"
                    :name-person="session.namePerson"
                    :known="enteredPeople"
                    :starts-open="callTranscripts.includes(session.file.value.fileId)"
                    :shows-times="config.showOverview"
                    :can-name="improvement.state.value !== 'working'"
                    @people="count => { hasPeople = count > 0 }" />

                <!-- Already during the recording: that is when people notice a wrong name -->
                <SectionPerson
                    v-if="session.file.value"
                    ref="sectionPerson"
                    :key="`person ${session.file.value.fileId}`"
                    :document="editorContainer"
                    :get-sections="session.getSections"
                    :get-element="session.getSectionElement"
                    :get-current="session.getCurrentSection"
                    :get-cuts="session.getCuts"
                    :name-person="session.namePerson"
                    :known="enteredPeople"
                    :can-name="improvement.state.value !== 'working'"
                    :can-undo="session.state.value === 'done'"
                    @done="isForMinutes && openMinutes()" />

                <div ref="workspaceBody" class="workspace__body">
                    <PeoplePanel
                        v-if="session.isBusy.value && (session.speakers.value.length || session.detectsSpeakers.value) && session.purpose.value === Purpose.MEETING"
                        :people="session.speakers.value"
                        :selected-id="session.selectedSpeakerId.value"
                        :speaking-id="session.liveSpeaker.value?.id"
                        :level="session.level.value"
                        :detects-speakers="session.detectsSpeakers.value"
                        :will-detect="improves"
                        :said-by="session.saidBy.value"
                        @select="session.selectSpeaker"
                        @rename="renamePerson"
                        @add="addPerson" />
                    <CaptionView
                        v-if="session.isBusy.value && session.purpose.value === Purpose.CAPTIONS"
                        :segments="session.spokenSegments.value"
                        :live-text="session.liveText.value"
                        :is-kept="session.file.value !== null"
                        @keep="keepCaptions" />
                    <div
                        v-show="session.file.value || session.hasOnlyText.value"
                        ref="workspaceDocument"
                        class="workspace__document"
                        :class="{
                            // Whoever has read along in large letters goes on reading here, also when they come back
                            'workspace__document--large': readingSize || [Purpose.DICTATION, Purpose.CAPTIONS].includes(session.purpose.value),
                            'workspace__document--hidden': session.isBusy.value && session.purpose.value === Purpose.CAPTIONS,
                        }"
                        :style="readingSize && { '--reading-size': readingSize }">
                        <NcLoadingIcon v-if="session.isTextAway.value" class="opening" :size="44" :name="t('scribe', 'The text will be back in a moment …')" />
                        <div v-show="!session.hasOnlyText.value" ref="editorContainer" class="workspace__editor" :class="{ 'workspace__editor--editing': isEditing }" :style="{ '--edit-hint': editHint }" @click="startEditing" />
                        <!-- The document did not open. Always there, because useFollowEnd() looks at what is there in the beginning. -->
                        <div v-show="session.hasOnlyText.value" class="workspace__collected" role="region" :aria-label="t('scribe', 'Text of the transcript')" tabindex="0">
                            <p v-for="(paragraph, i) in session.collectedText.value.split('\n\n')" :key="i">{{ paragraph }}</p>
                        </div>
                        <div v-if="session.isBusy.value" class="workspace__live">
                            <NcButton v-if="isAwayFromEnd" class="workspace__jump" variant="primary" @click="jumpToEnd">
                                <template #icon><DownIcon :size="20" /></template>
                                {{ t('scribe', 'Go to the latest text') }}
                            </NcButton>
                            <LiveLine
                                :text="session.liveText.value"
                                :is-first="!session.spokenSegments.value.length"
                                :speaker="session.purpose.value === Purpose.MEETING ? session.liveSpeaker.value : null" />
                        </div>
                    </div>
                </div>
            </div>
        </NcAppContent>

        <MinutesDialog
            v-if="minutesText !== null"
            :file="session.file.value"
            :title="session.title.value"
            :text="minutesText"
            :can-share="config.canShare"
            :can-open="config.hasOffice"
            :can-name="improvement.state.value !== 'working' && !session.hasOnlyText.value"
            @name="nameForMinutes"
            @share="share"
            @close="minutesText = null" />
        <ShareDialog
            v-if="shared"
            :file="shared.file"
            :title="shared.title"
            :people="shared.people"
            @close="shared = null" />
        <CorrectionDialog
            v-if="selectedWord !== null"
            :selected="selectedWord"
            :count-word="session.countWord"
            @close="selectedWord = null"
            @correct="correctWord" />
        <ImportDialog
            v-if="isImporting"
            :language="config.language"
            :import-recording="importRecording"
            @close="isImporting = false"
            @done="showImport" />
        <ConsentModal :show="pendingStart !== null" :purpose="pendingStart?.purpose" :keeps-sound="improves && willImprove(pendingStart)" @confirm="confirmStart" @cancel="pendingStart = null" />
    </NcContent>
</template>

<script setup>
import { ref, computed, nextTick, onMounted, onBeforeUnmount, shallowRef, watch } from 'vue'
import axios from '@nextcloud/axios'
import { loadState } from '@nextcloud/initial-state'
import { getCurrentUser, getRequestToken } from '@nextcloud/auth'
import { showConfirmation } from '@nextcloud/dialogs'
import '@nextcloud/dialogs/style.css'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { NcAppContent, NcButton, NcContent, NcLoadingIcon } from '@nextcloud/vue'
import DownIcon from 'vue-material-design-icons/ArrowDown.vue'
import CaptionView from './components/CaptionView.vue'
import ConsentModal from './components/ConsentModal.vue'
import CorrectionDialog from './components/CorrectionDialog.vue'
import ImportDialog from './components/ImportDialog.vue'
import ImprovementNote from './components/ImprovementNote.vue'
import LiveLine from './components/LiveLine.vue'
import MinutesDialog from './components/MinutesDialog.vue'
import PeoplePanel from './components/PeoplePanel.vue'
import ProblemView from './components/ProblemView.vue'
import RecordingBar from './components/RecordingBar.vue'
import ResultHeader from './components/ResultHeader.vue'
import SectionPerson from './components/SectionPerson.vue'
import ShareDialog from './components/ShareDialog.vue'
import StartView from './components/StartView.vue'
import TranscriptList from './components/TranscriptList.vue'
import TranscriptOverview from './components/TranscriptOverview.vue'
import { useFollowEnd } from './composables/useFollowEnd.js'
import { useImport } from './composables/useImport.js'
import { useImprovement } from './composables/useImprovement.js'
import { useSession } from './composables/useSession.js'
import { useTranscriptFiles } from './composables/useTranscriptFiles.js'
import { improvesLive } from './utils/engineChoice.js'
import { Purpose, PURPOSES } from './utils/purposes.js'
import { error } from './utils/logger.js'
import { releaseFile } from './utils/releaseFile.js'
import { isUnnamed } from './utils/overview.js'
import { readCaptionLook, rememberReadAlong, wasReadAlong } from './utils/captionLook.js'
import { replacedText } from './utils/replacedText.js'
import { readStartChoice, soundToKeep } from './utils/startChoice.js'
import { savedText, unsavedText } from './utils/savedText.js'
import { announce, announcement, offerUndo, tell, tellError } from './utils/tell.js'

const config = loadState('scribe', 'config', {})
/** IDs of the user's own transcripts of calls in Talk */
const callTranscripts = loadState('scribe', 'callTranscripts', [])
const user = getCurrentUser()
const folder = config.defaultFolder || '/Scribe'

const files = useTranscriptFiles({ userId: user.uid, folder })
let words = config.words ?? []
const improves = improvesLive(config)
const session = useSession({ user, files, improves, getWords: () => words })

const editorContainer = ref(null)
const pendingStart = ref(null)
const listFailed = ref(false)
const minutesText = ref(null) // transcript of the open minutes dialog
const showsWorkspace = computed(() => !['idle', 'failed'].includes(session.state.value))
let lastStart = null

// Follow the text while recording. In narrow windows the area around the
// document scrolls instead of the document itself.
const workspace = ref(null)
const workspaceBody = ref(null)
const workspaceDocument = ref(null)
const { isAway: isAwayFromEnd, jumpToEnd } = useFollowEnd({
    getScroller: () => [workspaceDocument.value, workspaceBody.value]
        .find(element => element && getComputedStyle(element).overflowY === 'auto') ?? null,
    content: editorContainer,
    isActive: session.isBusy,
    // A name in the text can be corrected with a click, see SectionPerson
    isPointedAt: () => Boolean(sectionPerson.value?.isInUse()) || editorContainer.value.querySelector('.ProseMirror > p :is(strong, b, .mention):hover') !== null,
})

async function loadFiles() {
    listFailed.value = false
    try {
        await files.load()
    } catch {
        listFailed.value = true
    }
}

function requestStart(options) {
    if (config.requireConsent && PURPOSES[options.purpose].needsConsent) {
        pendingStart.value = options
    } else {
        start(options)
    }
}

function confirmStart() {
    const options = pendingStart.value
    pendingStart.value = null
    start(options)
}

const hasMicrophone = ref(false)
function start(options) {
    lastStart = options
    hasMicrophone.value = options.source !== 'tab'
    return session.start({ ...options, container: editorContainer.value })
}

/** More for a dictation that was finished, maybe days ago */
function goOn() {
    const { keep, language } = readStartChoice()
    return start({ purpose: Purpose.DICTATION, source: 'microphone', keep: soundToKeep(Purpose.DICTATION, keep), language, goesOn: true })
}

function retry() {
    return start(lastStart)
}

/** See the styles below */
const SMALL_PX = 600
const MAX_READING_PX = 48
const readingSize = ref(null)
function setReadingSize(isReadAlong) {
    readingSize.value = isReadAlong ? `${Math.min(readCaptionLook().size, MAX_READING_PX)}px` : null
}
async function finish() {
    announcement.value = ''
    const isForReading = [Purpose.DICTATION, Purpose.CAPTIONS].includes(session.purpose.value)
    const isReadAlong = session.purpose.value === Purpose.CAPTIONS
    setReadingSize(isReadAlong)
    const isLonger = lastStart.goesOn
    await session.stop()
    if (isReadAlong && session.file.value) rememberReadAlong(session.file.value.fileId)
    // Whoever has just finished goes through it: what is new stands at the end
    isLonger ? showEnd() : showBeginning()
    // On an enlarged page, title and buttons would be all there is to see
    if (isForReading && !isLonger && session.file.value && window.innerHeight <= SMALL_PX) {
        // Behind the title and the date, which are followed by a line
        const text = editorContainer.value.querySelector('.ProseMirror > hr')?.nextElementSibling ?? workspaceDocument.value
        workspace.value.scrollTop += text.getBoundingClientRect().top - workspace.value.getBoundingClientRect().top
        tell(resultText())
    } else announce(resultText())
    await loadFiles()
}

/** What the page shows after the end, see ResultHeader */
function resultText() {
    const [hasFile, hasSound, hasFailed] = [session.file.value, session.audioFile.value, session.audioFailed.value]
    if (session.isTextUnsaved.value) return unsavedText()
    if (!hasFile && !hasSound) return hasFailed ? t('scribe', 'The recording could not be saved') : t('scribe', 'Nothing was saved')
    return hasFailed ? t('scribe', 'The text is saved, but the audio recording could not be stored.') : savedText(folder)
}

/**
 * The tools of the editor only appear for whoever writes there. Before, they were the first thing above the text: nobody
 * needed them, and many wondered what they are for. In their place it says how to change the text, so nothing moves.
 */
const isEditing = ref(false)
const editHint = JSON.stringify(t('scribe', 'You can change the text directly.')) // for the styles below
function followFocus({ target }) {
    // Not the frame around it, which gets the focus with a click beside the text
    if (editorContainer.value?.contains(target)) isEditing.value = target.closest('.ProseMirror, .text-menubar') !== null
    // The menus of the editor open elsewhere on the page
    else if (target.closest?.('#content-vue')) isEditing.value = false
}
function startEditing({ target }) {
    if (!isEditing.value && target.closest('.text-menubar')) session.focusText()
}
onMounted(() => document.addEventListener('focusin', followFocus))
onBeforeUnmount(() => document.removeEventListener('focusin', followFocus))

/** What scrolls depends on the size of the window */
function showBeginning() {
    for (const { value } of [workspace, workspaceBody, workspaceDocument]) value.scrollTop = 0
}

function showEnd() {
    for (const { value } of [workspace, workspaceBody, workspaceDocument]) value.scrollTop = value.scrollHeight
}

/** @returns {Promise<boolean>} false if something would get lost, and somebody wants to stay */
async function leave() {
    // While somebody has waited, a recording may have begun
    if (await session.close() || session.isBusy.value) return !session.isBusy.value
    const isSure = await showConfirmation({
        name: t('scribe', 'Discard what is not saved?'),
        text: unsavedText(),
        labelConfirm: t('scribe', 'Discard'),
        labelReject: t('scribe', 'Cancel'),
    })
    if (isSure) await session.close({ isSure })
    return isSure
}
async function saveAgain() {
    await session.saveAgain()
    if (session.isTextUnsaved.value) tellError(t('scribe', 'The text could not be saved.'))
}
/** Whoever has pressed the button, or the page has tried again by itself */
watch(session.isTextUnsaved, (is) => {
    if (is || session.state.value !== 'done' || !session.file.value) return
    announce(savedText(folder))
    loadFiles()
})

/** @param {boolean} hasNoMouse whoever opens it with the keyboard or a screen reader wants to be there, not in the list */
async function openTranscript(file, hasNoMouse = false) {
    if (!await leave()) return
    announcement.value = ''
    try {
        setReadingSize(wasReadAlong(file.fileId))
        await session.open(file, editorContainer.value)
        showBeginning()
        if (hasNoMouse) workspace.value.focus({ preventScroll: true })
        announce(t('scribe', '“{title}” is open', { title: file.title }, undefined, { escape: false, sanitize: false }))
    } catch (err) {
        error('Could not open transcript', err)
        // A page that is older than the Text app cannot open anything any more
        tellError(t('scribe', 'The transcript could not be opened. Reload the page and try again.'))
        await session.close({ isSure: true })
    }
}

// Let others read a transcript or its minutes: { file, title, people }
const shared = shallowRef(null)
function share(file, title) {
    minutesText.value = null
    const people = session.getSections().map(({ key, name, userId }) => [key, { key, name, userId }])
    shared.value = { file, title, people: [...new Map(people).values()] }
}

async function removeTranscript(file) {
    const plain = { escape: false, sanitize: false }
    const isSure = await showConfirmation({
        // Without the title: Nextcloud lays the X over a long one
        name: t('scribe', 'Delete this transcript?'),
        text: [
            config.hasTrash
                ? t('scribe', '“{title}” goes to the deleted files. You will find it there for a while, if you need it again after all.', { title: file.title }, undefined, plain)
                : t('scribe', '“{title}” cannot be brought back afterwards.', { title: file.title }, undefined, plain),
            t('scribe', 'Whoever you have shared it with cannot read it any more either.'),
            // It may as well belong to another recording of the same day
            file.hasSound && t('scribe', 'The sound recording with the same name stays in Files.'),
        ].filter(Boolean).join(' '),
        labelConfirm: t('scribe', 'Delete'),
        labelReject: t('scribe', 'Cancel'),
    })
    if (!isSure) return
    try {
        // Text keeps an open file locked
        if (session.file.value?.fileId === file.fileId) await session.close({ isSure: true })
        await files.remove(file)
        tell(t('scribe', '“{title}” is deleted', { title: file.title }, undefined, plain))
    } catch (err) {
        error('Could not delete a transcript', err)
        tellError(err.response?.status === 423
            ? t('scribe', '“{title}” is open in another window or at somebody else. Try again when it is closed.', { title: file.title }, undefined, plain)
            : t('scribe', '“{title}” could not be deleted.', { title: file.title }, undefined, plain))
    }
}

// More accurate text, written on the server after the recording
const improvedFile = ref(null) // second file, if the transcript had been changed
const finishedFileId = computed(() => session.state.value === 'done' ? session.file.value?.fileId ?? null : null)
const improvement = useImprovement(finishedFileId, useImprovedText)
watch(finishedFileId, () => { improvedFile.value = null })

async function useImprovedText(id) {
    const { data } = await session.replaceText(() => axios.post(generateUrl('/apps/scribe/api/recordings/{id}/apply', { id }), { notify: document.hidden }))
    if (data.isReplaced) {
        // The document cannot be shown here, so the page still has the text from the recording
        if (session.hasOnlyText.value) tell(t('scribe', 'The more accurate text is saved. Reload the page to see it.'))
        else tell(improvement.isImport.value ? t('scribe', 'The text is ready') : t('scribe', 'The text is now more accurate'))
        return
    }
    await loadFiles()
    improvedFile.value = files.files.value.find(file => file.fileId === data.fileId) ?? null
}

/** Only what ends up in a document is improved */
function willImprove(options) {
    return options !== null && options.keep !== 'audio' && PURPOSES[options.purpose].writesDocument
}

// Recordings made elsewhere
const isImporting = ref(false)
const { importRecording } = useImport(files)

async function showImport(file) {
    isImporting.value = false
    await loadFiles()
    await openTranscript(file)
}

// Correct a word everywhere, and in later recordings
const selectedWord = ref(null)
// … or who has said something
const sectionPerson = ref(null)
/** Everybody with a name in this recording, also those no voice was taken for. An older transcript has nothing to do with them. */
const enteredPeople = computed(() => session.purpose.value === null ? [] : session.speakers.value.filter(({ name }) => !isUnnamed(name)).map(({ name, assignedUser }) => ({ name, userId: assignedUser?.id ?? null })))
let isForMinutes = false // back to them as soon as everybody has a name
function openMinutes() {
    isForMinutes = false
    minutesText.value = session.getText()
}
function nameForMinutes() {
    minutesText.value = null
    isForMinutes = true
    sectionPerson.value.openUnnamed()
}
const hasPeople = ref(false)

async function correctWord({ wrong, right, count, remembers, goesOn }) {
    if (!goesOn) selectedWord.value = null
    const takeBack = session.correctWord(wrong, right)
    if (!takeBack) {
        tellError(t('scribe', 'The text could not be changed.'))
        return
    }
    const remembered = remembers ? rememberWord(right, wrong) : null
    offerUndo(replacedText({ wrong, right, count, remembers }), async () => {
        if (!takeBack()) tellError(t('scribe', 'The text has been changed since. Use undo in the text instead.'))
        const before = await remembered
        if (before) await saveWords(before)
    }, { isSaid: goesOn })
}

/** @returns {Promise<Array|null>} the words before, null if it failed */
async function rememberWord(word, heard) {
    try {
        const { data } = await axios.post(generateUrl('/apps/scribe/api/words'), { word, heard })
        words = data.allWords
        return data.before
    } catch (err) {
        error('Could not remember a word', err)
        tellError(t('scribe', 'The word is corrected here, but could not be remembered for new recordings.'))
        return null
    }
}

async function saveWords(own) {
    try {
        words = (await axios.put(generateUrl('/apps/scribe/api/settings'), { words: own })).data.allWords
    } catch (err) {
        error('Could not restore the words', err)
        tellError(t('scribe', 'The change could not be saved.'))
    }
}

async function rename(title) {
    try {
        const isShown = await session.rename(title)
        await loadFiles()
        if (isShown) tell(t('scribe', 'Title changed'))
    } catch (err) {
        error('Could not rename transcript', err)
        tellError(t('scribe', 'The title could not be changed.'))
    }
}

async function keepCaptions() {
    try {
        await session.keepCaptions()
    } catch {
        tellError(t('scribe', 'The text could not be saved.'))
    }
}

function addPerson(name, assignedUser) {
    const { id } = session.addSpeaker({ name, user: assignedUser })
    // If the voices are told apart, everything would go to this person from now on
    if (!session.detectsSpeakers.value) session.selectSpeaker(id)
    keepFocus()
}

function renamePerson(...person) {
    session.renameSpeaker(...person)
    keepFocus()
}

/** What a screen reader says when the focus comes here. Without it, that is everything that stands here, in one go. */
const workspaceLabel = computed(() => ({
    connecting: t('scribe', 'Getting ready …'),
    recording: session.purpose.value === Purpose.CAPTIONS ? t('scribe', 'Read along') : t('scribe', 'The recording is running'),
    paused: t('scribe', 'Paused'),
    finishing: t('scribe', 'Writing down the last words …'),
}[session.state.value] ?? t('scribe', 'Transcript')))

/**
 * A focused button that disappears would send keyboard users back to the top
 * of the page. From here, Tab leads to the next button and the shortcuts work.
 */
async function keepFocus() {
    await nextTick()
    const isLost = !document.activeElement || document.activeElement === document.body
    if (isLost && showsWorkspace.value) workspace.value?.focus({ preventScroll: true })
}
watch(session.state, keepFocus)

async function copy() {
    try {
        await navigator.clipboard.writeText(session.getText())
        tell(t('scribe', 'Text copied'))
    } catch (err) {
        error('Copy failed', err)
        tellError(t('scribe', 'The text could not be copied.'))
    }
}

/** Shortcuts work only while recording and never while typing. */
function handleKeydown(event) {
    const isTyping = event.target.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"]')
    if (isTyping || event.ctrlKey || event.metaKey || event.altKey) return
    const state = session.state.value
    // The space bar already presses a focused button
    if (event.key === ' ' && !event.target.closest?.('button, a') && ['recording', 'paused'].includes(state)) {
        event.preventDefault()
        state === 'recording' ? session.pause() : session.resume()
    } else if (/^[1-9]$/.test(event.key) && state === 'recording' && session.purpose.value === Purpose.MEETING) {
        const person = session.speakers.value[Number(event.key) - 1]
        if (!person) return
        session.selectSpeaker(person.id)
        // Otherwise the space bar would press the person clicked before
        workspace.value?.focus({ preventScroll: true })
    }
}

/** Closing the tab mid-recording would lose the last words. */
function warnBeforeLeaving(event) {
    if (session.isBusy.value || session.isTextUnsaved.value || session.soundsUnderWay.value) event.preventDefault()
    // Chrome does not always deliver a beacon sent on pagehide when reloading
    else release()
}

function release() {
    if (session.file.value) releaseFile(session.file.value.fileId)
}

/** Somebody may have deleted or added something in Files meanwhile */
function lookAgain() {
    if (!document.hidden && !session.isBusy.value) loadFiles()
}

/** Open the transcript of a call from Talk: #transcript=7&minutes */
const readLink = () => new URLSearchParams(window.location.hash.slice(1))
/** Until then no start page: people believed to be in the wrong place */
const isFollowingLink = ref(readLink().has('transcript'))
async function openFromLink() {
    const link = readLink()
    if (!link.has('transcript')) return
    // Reloading the page must not open it again
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
    const file = files.files.value.find(({ fileId }) => fileId === Number(link.get('transcript')))
    if (!file) {
        tellError(t('scribe', 'The transcript could not be opened.'))
        return
    }
    await openTranscript(file)
    if (link.has('minutes') && session.state.value === 'done') minutesText.value = session.getText()
}

onMounted(() => {
    loadFiles().then(openFromLink).finally(() => { isFollowingLink.value = false })
    window.addEventListener('pagehide', release)
    document.addEventListener('visibilitychange', lookAgain)
    document.addEventListener('keydown', handleKeydown)
    window.addEventListener('beforeunload', warnBeforeLeaving)
})
onBeforeUnmount(() => {
    window.removeEventListener('pagehide', release)
    document.removeEventListener('visibilitychange', lookAgain)
    document.removeEventListener('keydown', handleKeydown)
    window.removeEventListener('beforeunload', warnBeforeLeaving)
})
</script>

<style scoped>
.opening {
    margin-top: 20vh;
}
.workspace .opening {
    margin-top: 48px;
}
.workspace {
    position: relative; /* for the skip link, otherwise the bar of Nextcloud covers it */
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
}
.workspace:focus {
    outline: none;
}
.workspace__skip {
    position: absolute;
    z-index: 1;
    inset-block-start: 8px;
    inset-inline-start: 56px;
    margin: 0;
    opacity: 0;
    pointer-events: none;
}
.workspace__skip:focus-visible {
    opacity: 1;
    pointer-events: auto;
}
.workspace__body {
    display: flex;
    flex: 1;
    min-height: 0;
}
/* An open timeline needs much room. In a small window nothing would be left of the text, so everything scrolls there. */
.workspace--finished {
    overflow-y: auto;
}
.workspace--finished .workspace__body {
    min-height: 300px;
}
.workspace__document {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
}
.workspace__collected {
    flex: 1 0 auto;
    width: calc(100% - 32px);
    max-width: 720px;
    margin: 0 auto;
    padding: 16px;
    white-space: pre-wrap;
    user-select: text;
}
.workspace__collected p {
    margin: 0 0 1em;
}
.workspace__collected p:first-child {
    font-size: 1.4em;
    font-weight: 600;
}
.workspace__collected:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
}
.workspace__document--hidden {
    display: none;
}
.workspace__editor {
    flex: 1;
}
.workspace__live {
    position: sticky;
    bottom: 0;
    z-index: 1;
    display: flex;
    flex-direction: column;
}
.workspace__jump {
    align-self: center;
    margin-bottom: 8px;
}
/* The tools of the editor, see startEditing(). Their place stays, otherwise the text would move away from under the mouse. */
.workspace__editor:not(.workspace__editor--editing) :deep(.text-menubar) {
    visibility: hidden !important; /* Text shows it with a strong rule of its own */
}
.workspace__editor:not(.workspace__editor--editing) :deep(.text-menubar)::before {
    content: var(--edit-hint);
    visibility: visible;
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    /* In one line with the text below */
    padding-inline-start: calc(max(0px, (100% - var(--text-editor-max-width, 100%)) / 2) + 14px);
    background: var(--color-main-background);
    color: var(--color-text-maxcontrast);
    cursor: text;
}
/* "Start writing or type '/' to add": it looks like the last sentence of the transcript */
.workspace__editor:not(.workspace__editor--editing) :deep(.ProseMirror .is-empty)::before {
    content: none !important;
}
/* A click on a name says who it was, see SectionPerson. The pen shows it, also where nobody has a mouse to try. */
.workspace__editor :deep(.ProseMirror > p > :first-child:is(strong, b, .mention):has(+ em)) {
    border-radius: 4px;
    cursor: pointer;
}
.workspace__editor :deep(.ProseMirror > p > :first-child:is(strong, b, .mention):has(+ em)):hover {
    text-decoration: underline;
}
.workspace__editor :deep(.ProseMirror > p > :first-child:is(strong, b, .mention):has(+ em))::after {
    content: '';
    display: inline-block;
    width: 15px;
    height: 15px;
    margin-inline-start: 5px;
    background: var(--color-text-maxcontrast);
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M14.06,9L15,9.94L5.92,19H5V18.08L14.06,9M17.66,3C17.41,3 17.15,3.1 16.96,3.29L15.13,5.12L18.88,8.87L20.71,7.04C21.1,6.65 21.1,6 20.71,5.63L18.37,3.29C18.17,3.09 17.92,3 17.66,3M14.06,6.19L3,17.25V21H6.75L17.81,9.94L14.06,6.19Z'/%3E%3C/svg%3E") center / contain no-repeat;
    vertical-align: -2px;
}
.workspace__document--large :deep(.ProseMirror) {
    font-size: var(--reading-size, 1.3em);
    line-height: 1.6;
}
/* Only what was said has to be that large, not the date and the times */
.workspace__document--large :deep(.ProseMirror > p:has(> em:last-child)) {
    font-size: 16px;
}
@media (max-width: 720px) {
    .workspace__body {
        flex-direction: column;
        overflow-y: auto;
    }
    .workspace__document {
        overflow-y: visible;
    }
}
/* Enlarged pages: title and buttons scroll away with the text, otherwise only a third of the window is left for reading */
@media (max-height: 600px) {
    /* … and the tools would lie over the text */
    .workspace__editor:not(.workspace__editor--editing) :deep(.text-menubar)::before {
        content: none;
    }
    .workspace--finished .workspace__body {
        flex: none;
        min-height: 0;
        overflow: visible;
    }
    .workspace--finished .workspace__document {
        overflow: visible;
        /* The button for the list of transcripts lies over the text that scrolls by */
        padding-inline-start: 36px;
    }
}
</style>

<style>
/* The messages of Nextcloud would lie over the title and the buttons, which people often need next */
@media (min-height: 600px) {
    body:has(.workspace--finished):not(:has(.modal-mask)) .toastify.dialogs.toastify-top {
        margin-top: 185px;
    }
}
</style>
