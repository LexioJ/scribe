<template>
    <NcDialog
        :name="t('scribe', 'Create minutes')"
        size="large"
        :close-on-click-outside="false"
        @closing="close">
        <!-- With a name: otherwise a screen reader says everything that stands here in one go when the focus comes -->
        <div ref="content" class="minutes" role="group" :aria-label="t('scribe', 'Minutes')" tabindex="-1" @focusin="remember" @keydown.esc="leaveField">
            <p class="hidden-visually" role="status">{{ stepText }}</p>
            <NcLoadingIcon v-if="step === 'loading'" :size="32" />

            <NcNoteCard v-else-if="step === 'failed'" type="error">
                {{ t('scribe', 'The templates could not be loaded. Please try again later.') }}
            </NcNoteCard>

            <template v-else-if="step === 'choose'">
                <fieldset>
                    <legend>{{ t('scribe', 'Which template?') }}</legend>
                    <NcCheckboxRadioSwitch
                        v-for="item in templates"
                        :key="item.id"
                        v-model="templateId"
                        type="radio"
                        name="scribe-template"
                        :value="item.id"
                        :description="item.placeholders.map(({ name }) => name).join(', ')">
                        {{ item.name }}
                    </NcCheckboxRadioSwitch>
                </fieldset>
                <!-- Whoever makes the minutes has to know, and can write it into them -->
                <NcNoteCard v-if="transcript.remark" type="warning">{{ transcript.remark }}</NcNoteCard>
                <NcNoteCard v-if="unnamed.length" type="warning">
                    <template v-if="canName">{{ t('scribe', 'Without a name so far: {names}. If you enter the names first, they will also appear in the minutes.', { names: unnamed.join(', ') }, undefined, plain) }}</template>
                    <template v-else>{{ t('scribe', 'Without a name so far: {count}', { count: unnamed.join(', ') }, undefined, plain) }}. {{ t('scribe', 'You can enter names as soon as the more accurate text is ready.') }}</template>
                    <NcButton v-if="canName" class="minutes__name" variant="secondary" @click="$emit('name')">{{ t('scribe', 'Name them now') }}</NcButton>
                </NcNoteCard>
                <NcNoteCard v-if="Object.keys(transcript.notes).length" type="success">
                    {{ t('scribe', 'What stands in the overview is taken over word for word.') }}
                </NcNoteCard>
                <NcNoteCard v-if="hasAi" type="info">
                    {{ t('scribe', 'The AI set up in {platform} reads the transcript and drafts the sections. Your administration decides which AI that is and where it runs.', { platform: platformName() }, undefined, { escape: false, sanitize: false }) }}
                </NcNoteCard>
                <NcNoteCard v-else type="info">
                    {{ t('scribe', 'No AI is set up in {platform}. You can fill in the sections yourself.', { platform: platformName() }, undefined, { escape: false, sanitize: false }) }}
                </NcNoteCard>
            </template>

            <div v-else-if="step === 'working'" class="minutes__working">
                <NcProgressBar :value="Math.round(doneCount / taskCount * 100)" size="medium" />
                <div role="status">
                    <p>{{ t('scribe', 'The AI is reading the transcript. This usually takes a few minutes.') }}</p>
                    <p v-if="taskCount > 1">{{ t('scribe', 'Step {current} of {total}', { current: Math.min(doneCount + 1, taskCount), total: taskCount }) }}</p>
                </div>
                <NoConnection keeps-room />
            </div>

            <template v-else-if="step === 'review'">
                <NcNoteCard v-if="isKept" type="success">
                    {{ t('scribe', 'This is your draft from before.') }}
                    <NcButton class="minutes__name" variant="secondary" :disabled="isSaving" @click="startOver">{{ t('scribe', 'Discard draft') }}</NcButton>
                </NcNoteCard>
                <!-- Nothing here changes without a word -->
                <NcNoteCard v-if="news.length" type="info">
                    {{ t('scribe', 'The overview has changed since then. This has been taken over, everything else is as you left it:') }}
                    <ul class="minutes__entries">
                        <li v-for="(line, i) in news" :key="i">{{ line }}</li>
                    </ul>
                </NcNoteCard>
                <NcNoteCard v-if="aiFailed || isEmpty" :type="aiFailed ? 'warning' : 'info'">
                    {{ aiFailed ? t('scribe', 'The AI did not deliver a result. You can fill in the sections yourself.') : t('scribe', 'Without AI, the sections are still empty.') }} {{ captionsHint }}
                    <NcButton v-if="hasAi" class="minutes__name" variant="secondary" :disabled="isSaving" @click="draft">{{ t('scribe', 'Draft with AI') }}</NcButton>
                </NcNoteCard>
                <NcNoteCard v-else-if="usedAi" type="info">
                    {{ t('scribe', 'AI can sometimes make mistakes and misread what was said, or background noise.') }}
                    {{ readingHint }}
                    {{ captionsHint }}
                </NcNoteCard>
                <NcNoteCard v-else-if="captionsHint" type="info">{{ captionsHint }}</NcNoteCard>
                <NcNoteCard v-if="homeless.length" type="info">
                    {{ t('scribe', 'This template has no section for these entries of the overview. Copy what should not be missing:') }}
                    <template v-for="{ kind, texts } in homeless" :key="kind">
                        <p class="minutes__kind">{{ kindTitle(kind) }}</p>
                        <ul class="minutes__entries">
                            <li v-for="(entry, i) in texts" :key="i">{{ entry }}</li>
                        </ul>
                    </template>
                </NcNoteCard>
                <p class="minutes__hint">{{ t('scribe', 'Each line becomes its own paragraph or bullet point.') }} {{ t('scribe', 'You can close this window and go on later: the draft stays.') }}</p>
                <div v-for="field in shownFields" :key="field.name" class="minutes__field" :data-marked="(!isDraftList(field) && doubt(field) !== '') || laterIn(field).some(({ isOpen }) => isOpen) || undefined">
                    <NcTextField v-if="field.kind === 'fact' && field.fact !== 'agenda'" v-model="values[field.name]" :label="field.name" />
                    <DraftLines
                        v-else-if="isDraftList(field)"
                        v-model="values[field.name]"
                        :label="field.name"
                        :drafted="drafted.get(field.name)"
                        :check="line => checkLine(line, field)"
                        :around="passages => evidence.listAround(passages)"
                        :confirmed="confirmed"
                        :move-to="['decision', 'task'].includes(field.note) ? openField?.name : undefined"
                        :as-moved="openPointOf"
                        @confirm="line => confirmed.add(line)"
                        @marks="count => { marks[field.name] = count }"
                        @move="moveToOpen"
                        @move-back="takeBack" />
                    <NcTextArea
                        v-else
                        v-model="values[field.name]"
                        :label="field.name"
                        resize="vertical"
                        :rows="rows[field.name]"
                        :helper-text="helperText(field)"
                        :aria-describedby="hadDoubt(field) ? `${id}-${field.name}-check` : undefined" />
                    <PleaseCheck
                        v-if="hadDoubt(field)"
                        class="minutes__check"
                        :text-id="`${id}-${field.name}-check`"
                        :reason="doubt(field)"
                        @leave="confirmed.add(drafted.get(field.name))" />
                    <!-- From the overview, and something else was settled later. As high as it was once it is done: nothing moves away from under the mouse. -->
                    <div v-for="{ change, isOpen, height } in laterIn(field)" :key="keyOf(change)" :data-later="keyOf(change)" :style="{ minHeight: height ? `${height}px` : undefined }">
                        <p class="minutes__later">{{ lineOf(change.note) }}</p>
                        <NoteCard
                            v-if="isOpen && correcting?.key === keyOf(change)"
                            is-editing
                            is-in-review
                            :note="versionOf(change.note, change)"
                            :before="change.note"
                            :people="talkers"
                            :day="day"
                            :speeches="change.quote.around"
                            :said-at="change.quote.at"
                            :can-show-place="false"
                            @save="typed => settle(change, field, typed)"
                            @cancel="closeForm(change)" />
                        <ChangedHint v-else-if="isOpen" :change="change" :can-edit="!isSaving" @remove="settle(change, field, null)" @change="height => { correcting = { key: keyOf(change), height } }" @leave="leaveEntry(change)" />
                        <PleaseCheck v-else reason="" :text="lineOf(change.note)" :text-id="`${id}-${keyOf(change)}`" />
                    </div>
                    <SaidBelow
                        v-if="numbersOf(field).length"
                        class="minutes__numbers"
                        :passages="numbersOf(field)"
                        :around="passages => evidence.listAround(passages)"
                        :text-id="`${id}-${field.name}`"
                        is-list />
                </div>
                <NcNoteCard v-if="saveFailed" type="error">
                    {{ t('scribe', 'The document could not be saved. Check whether you may write to the folder and whether your storage is full.') }}
                </NcNoteCard>
            </template>

            <NcEmptyContent
                v-else-if="step === 'done'"
                :name="t('scribe', 'The minutes are ready')"
                :description="document.path">
                <template #icon><CheckIcon /></template>
                <template #action>
                    <div class="minutes__result">
                        <NcNoteCard v-if="shareFailed" type="error" role="alert">
                            {{ t('scribe', 'The document could not be posted. Maybe sharing is not allowed here.') }}
                        </NcNoteCard>
                        <p v-if="isInChat" role="status">{{ t('scribe', 'It is in the chat of “{name}” now.', document.conversation, undefined, plain) }}</p>
                        <div class="minutes__done">
                            <NcButton v-if="canPost" variant="primary" :disabled="isSharing" @click="shareInChat">
                                {{ t('scribe', 'Post in the chat of “{name}”', document.conversation, undefined, plain) }}
                            </NcButton>
                            <NcButton v-if="canOpen" :variant="canPost ? 'secondary' : 'primary'" :href="`${fileUrl(document)}&openfile=true`" target="_blank">
                                {{ t('scribe', 'Open') }}<span class="hidden-visually"> {{ t('scribe', '(new tab)') }}</span>
                            </NcButton>
                            <NcButton :variant="canPost || canOpen ? 'secondary' : 'primary'" :href="downloadUrl" download @click="tell(t('scribe', 'The download has begun'))">
                                <template #icon><DownloadIcon :size="20" /></template>
                                {{ t('scribe', 'Download') }}
                            </NcButton>
                            <NcButton v-if="canShare" @click="$emit('share', document, titleOf(document))">
                                <template #icon><ShareIcon :size="20" /></template>
                                {{ t('scribe', 'Share') }}
                            </NcButton>
                            <NcButton :href="generateUrl('/f/{id}', { id: document.fileId })" target="_blank">
                                {{ t('scribe', 'Show in Files') }}<span class="hidden-visually"> {{ t('scribe', '(new tab)') }}</span>
                            </NcButton>
                            <NcButton v-if="templates.length > 1" :title="t('scribe', 'Your texts are kept as far as they fit the other template')" @click="chooseAnother">
                                {{ t('scribe', 'Use another template') }}
                            </NcButton>
                        </div>
                    </div>
                </template>
            </NcEmptyContent>
        </div>

        <template #actions>
            <template v-if="step === 'choose'">
                <!-- Not "fill in myself": most of it stands there already -->
                <NcButton :variant="hasAi ? 'tertiary' : 'primary'" @click="showReview">
                    {{ hasAi ? t('scribe', 'Continue without AI') : t('scribe', 'Continue') }}
                </NcButton>
                <NcButton v-if="hasAi" variant="primary" @click="draft">
                    {{ t('scribe', 'Draft with AI') }}
                </NcButton>
            </template>
            <NcButton v-else-if="step === 'working'" @click="cancelDraft">
                {{ t('scribe', 'Continue without AI') }}
            </NcButton>
            <template v-else-if="step === 'review' && isAsking && markCount">
                <p :id="`${id}-ask`" class="minutes__ask">{{ t('scribe', 'Still to be checked: {count}', { count: markCount }) }}</p>
                <NcButton variant="tertiary" :aria-describedby="`${id}-ask`" @click="save">{{ t('scribe', 'Create anyway') }}</NcButton>
                <NcButton ref="showNext" variant="primary" :aria-describedby="`${id}-ask`" @click="goToNextMark">{{ t('scribe', 'Show the next one') }}</NcButton>
            </template>
            <template v-else-if="step === 'review'">
                <!-- First, so that the others stay where they are when it is gone. All three have short names: on a page enlarged to 200 % they are cut off otherwise. -->
                <NcButton v-if="markCount" @click="goToNextMark">
                    <template #icon><ArrowDownIcon :size="20" /></template>
                    {{ t('scribe', '{count} left to check', { count: markCount }) }}
                </NcButton>
                <NcButton v-if="templates.length > 1" variant="tertiary" :title="t('scribe', 'Your texts are kept as far as they fit the other template')" :disabled="isSaving" @click="chooseAnother">
                    {{ t('scribe', 'Use another template') }}
                </NcButton>
                <NcButton variant="primary" :disabled="isSaving" @click="create">
                    {{ t('scribe', 'Create Word document') }}
                </NcButton>
            </template>
        </template>
    </NcDialog>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, useId, watch } from 'vue'
import { getCurrentUser } from '@nextcloud/auth'
import axios from '@nextcloud/axios'
import { translate as t } from '@nextcloud/l10n'
import { generateRemoteUrl, generateUrl } from '@nextcloud/router'
import { NcButton, NcCheckboxRadioSwitch, NcDialog, NcEmptyContent, NcLoadingIcon, NcNoteCard, NcProgressBar, NcTextArea, NcTextField } from '@nextcloud/vue'
import ArrowDownIcon from 'vue-material-design-icons/ArrowDown.vue'
import CheckIcon from 'vue-material-design-icons/Check.vue'
import ShareIcon from 'vue-material-design-icons/ShareVariant.vue'
import DownloadIcon from 'vue-material-design-icons/TrayArrowDown.vue'
import DraftLines from './DraftLines.vue'
import NoConnection from './NoConnection.vue'
import ChangedHint from './ChangedHint.vue'
import NoteCard from './NoteCard.vue'
import PleaseCheck from './PleaseCheck.vue'
import SaidBelow from './SaidBelow.vue'
import { runTextTask } from '../composables/useAiTask.js'
import { toFileName } from '../composables/useTranscriptFiles.js'
import { contradictionText, correctLine, findContradiction } from '../utils/contradiction.js'
import { dateLine, isInOwnLanguage } from '../utils/deadline.js'
import { findForeignWords, findNewNumbers, isValueIn, listValues } from '../utils/draftCheck.js'
import { readDate } from '../utils/due.js'
import { durationText } from '../utils/duration.js'
import { createEvidence } from '../utils/evidence.js'
import { fileUrl } from '../utils/fileUrl.js'
import { error } from '../utils/logger.js'
import { isRepeatedFrom, lineOf, splitPerson } from '../utils/notes.js'
import { toQuestion } from '../utils/openQuestion.js'
import { buildMergePrompt, buildPrompt, isProse, parseAnswer, placeholderKind, readTranscript, splitText, withoutItemNumbers } from '../utils/minutes.js'
import { versionOf } from '../utils/changedLater.js'
import { focusOn } from '../utils/focus.js'
import { KINDS, kindTitle } from '../utils/noteKinds.js'
import { findDraft, forgetDraft, keepDraft } from '../utils/keptDrafts.js'
import { isUnnamed } from '../utils/overview.js'
import { platformName } from '../utils/platform.js'
import { titleAlone } from '../utils/purposes.js'
import { newKey } from '../utils/recordingKey.js'
import { shareWithConversation } from '../utils/shareWithConversation.js'
import { markElement } from '../utils/showPassage.js'
import { tell } from '../utils/tell.js'
import { certainLanguage, isDraftInOther } from '../utils/textLanguage.js'
import { mergeOverview } from '../utils/mergeOverview.js'
import { nameWeeks, withoutWeeks } from '../utils/weeks.js'
import { useOwnDialog } from '../utils/ownDialogs.js'

useOwnDialog()

const props = defineProps({
    file: { type: Object, required: true },
    title: { type: String, required: true },
    /** Plain text of the transcript */
    text: { type: String, required: true },
    /** The administrators allow it to this user */
    canShare: { type: Boolean, default: false },
    /** An app is there that shows Word documents in the browser */
    canOpen: { type: Boolean, default: false },
    /** False while a better text is on its way, which would not replace a changed one */
    canName: { type: Boolean, default: true },
    /** The text comes from the captions of a call */
    isFromCaptions: { type: Boolean, default: false },
    /** Entries of the overview that may no longer hold, see changedLater.js */
    changes: { type: Array, default: () => [] },
})
/**
 * name: the user wants to say who the people without a name are
 * share: others shall read the finished document. File, title
 * correct: what was settled later takes the place of an entry, in the words somebody has saved, in the overview as well; remove: it was dropped; leave: the entry is right
 */
const emit = defineEmits(['close', 'name', 'share', 'correct', 'remove', 'leave'])

const TEMPLATE_KEY = 'scribe-template'
const plain = { escape: false, sanitize: false }
const id = useId()

/** "Achttausend Euro" stood as "acht Euro" in the captions of a real call. The rest is missing there already, so no rule of ours can notice it. */
const captionsHint = props.isFromCaptions
    ? t('scribe', 'Captions sometimes leave something out in numbers. Please compare amounts and dates with your own documents.')
    : ''

/** loading | failed | choose | working | review | done */
const step = ref('loading')
const templates = ref([])
const templateId = ref(null)
const hasAi = ref(false)
const values = reactive({})
/** What the AI has written, by section */
const drafted = reactive(new Map())
/** Where the text of a section comes from: templates may use one name for different things */
const answered = new Map()
const usedAi = ref(false)
/** Sections the AI was asked for */
const asked = new Set()
/** Somebody has closed the dialog with this draft before */
const isKept = ref(false)
const aiFailed = ref(false)
const saveFailed = ref(false)
const isSaving = ref(false)
const document = ref(null)
const titleOf = ({ path }) => path.split('/').at(-1).replace(/\.\w+$/, '')
const downloadUrl = computed(() => `${generateRemoteUrl('dav')}/files/${[getCurrentUser().uid, ...document.value.path.split('/').filter(Boolean)].map(encodeURIComponent).join('/')}`)

/** The button somebody has pressed is gone with every step. Without this, a screen reader would be back at "Close". */
const content = ref(null)
const stepText = ref('')
watch(step, async (now) => {
    stepText.value = {
        failed: t('scribe', 'The templates could not be loaded. Please try again later.'),
        working: t('scribe', 'The AI is reading the transcript. This usually takes a few minutes.'),
        review: reviewText(),
        done: t('scribe', 'The minutes are ready'),
    }[now] ?? ''
    await nextTick()
    // The dialog itself begins at "Close", which comes last
    const first = now === 'choose' ? content.value?.querySelector('input:checked, input') : null
    ;(first ?? content.value)?.focus({ preventScroll: true })
})

/** Somebody goes on without the AI, and nothing stands there yet. As it was at the beginning, otherwise the hint goes with the first letter, and everything moves. */
const isEmpty = ref(false)
/** Whoever has pressed "Continue without AI" by mistake only finds empty fields */
function reviewText() {
    if (isKept.value) return `${t('scribe', 'This is your draft from before.')} ${news.value.length ? `${t('scribe', 'The overview has changed since then. This has been taken over, everything else is as you left it:')} ${news.value.join(', ')}. ` : ''}${t('scribe', 'Please check everything.')}`
    if (usedAi.value) return t('scribe', 'The draft is ready. Please check everything.')
    return isEmpty.value && !aiFailed.value ? t('scribe', 'Without AI, the sections are still empty.') : t('scribe', 'Please check everything.')
}

const transcript = readTranscript(props.text)
const knownText = withoutItemNumbers(props.text)
/** 'German' | 'English' | null: decided once, for all of it */
const spokenLanguage = certainLanguage(transcript.body)
const unnamed = transcript.participants.filter(isUnnamed)

/** The day of the recording, null if nobody knows it */
const day = readDate(transcript.date) ? new Date(`${readDate(transcript.date)}T00:00`) : null
/** Lines with a date → the words of the AI, which are those of the conversation */
const wordsOf = new Map()
/** "By tomorrow" is wrong for whoever reads the minutes next week. In a test, four of eight people put in the date themselves. */
function dateLines(text, { note }) {
    const hasDates = note === 'task' && day && isInOwnLanguage(transcript.body)
    return text.split('\n').map((line) => {
        const dated = nameWeeks(hasDates ? dateLine(line, day) : line, day)
        if (dated !== line) wordsOf.set(dated, line)
        return dated
    }).join('\n')
}
const originalOf = (text) => text.split('\n').map(line => wordsOf.get(line) ?? withoutWeeks(line, day)).join('\n')
const fieldsOf = (template) => (template?.placeholders ?? []).map(placeholder => ({ name: placeholder.name, ...placeholderKind(placeholder) }))
const fields = computed(() => fieldsOf(templates.value.find(({ id }) => id === templateId.value)))
// The transcript is inserted as it is; it can be edited in the editor
const shownFields = computed(() => fields.value.filter(({ fact }) => fact !== 'transcript'))

// The browser may refuse to store anything
function readLastTemplate() {
    try {
        return localStorage.getItem(TEMPLATE_KEY)
    } catch {
        return null
    }
}

function storeLastTemplate() {
    try {
        localStorage.setItem(TEMPLATE_KEY, templateId.value)
    } catch {
        // Then the first one is suggested next time
    }
}

/** As it was in the last review: another template may already have dropped what does not fit to it */
let lastReview = null
const describeDraft = () => ({ templateId: templateId.value, title: ownTitle.value, notes: transcript.notes, asked: [...asked], values: { ...values }, drafted: [...drafted], answered: [...answered], wordsOf: [...wordsOf], confirmed: [...confirmed] })

/**
 * What was said decides whether a draft still fits. An entry in the overview does not change that: people close the dialog to
 * add one that is missing, and then the whole draft was gone.
 */
const saidText = JSON.stringify([transcript.date, transcript.start, transcript.end, transcript.body])

/** What came from the overview into the draft: "New: …" */
const news = ref([])
function followOverview({ notes: before, title }) {
    const now = transcript.notes
    if (values[titleField.value?.name]?.trim() === title) values[titleField.value.name] = ownTitle.value
    const all = [...fields.value, ...templates.value.flatMap(fieldsOf)]
    const told = new Map()
    for (const name of Object.keys(values)) {
        const field = all.find(other => other.name === name && other.note)
        if (!field) continue
        const { note } = field
        const [entries, wanted] = [before[note] ?? [], now[note] ?? []]
        // Its text may come from another template, see dropUnfitting()
        if (answered.get(name) === (entries.length ? note : field.instruction)) answered.set(name, sourceOf(field))
        const ofAi = drafted.get(name)?.split('\n') ?? []
        const merged = mergeOverview(values[name], entries, wanted, ofAi)
        // As in a new draft: what the AI has written about the same thing goes
        const others = KINDS.flatMap(kind => now[kind]?.filter(entry => !before[kind]?.includes(entry)) ?? [])
        values[name] = merged.text.split('\n').filter(line => wanted.includes(line) || !ofAi.includes(line) || !isRepeatedFrom(others, line)).join('\n')
        told.set(note, merged)
    }
    const listAll = (key) => [...told.values()].flatMap(merged => merged[key])
    news.value = [
        ...listAll('added').map(note => t('scribe', 'New: {note}', { note }, undefined, plain)),
        ...listAll('changed').map(note => t('scribe', 'Changed: {note}', { note }, undefined, plain)),
        ...listAll('removed').map(note => t('scribe', 'Removed: {note}', { note }, undefined, plain)),
        ...listAll('kept').map(note => t('scribe', 'Removed there, but still here because you have changed it: {note}', { note }, undefined, plain)),
    ]
}

/** @returns {boolean} whether there is one, with a template that still exists */
function restoreDraft() {
    const draft = findDraft(props.file.fileId, saidText)
    if (!templates.value.some(({ id }) => id === draft?.templateId)) return false
    templateId.value = draft.templateId
    Object.assign(values, draft.values)
    for (const [kept, map] of [[draft.drafted, drafted], [draft.answered, answered], [draft.wordsOf, wordsOf]]) for (const [key, value] of kept) map.set(key, value)
    for (const line of draft.confirmed) confirmed.add(line)
    for (const name of draft.asked) asked.add(name)
    followOverview(draft)
    usedAi.value = drafted.size > 0
    isKept.value = true
    showReview()
    return true
}

function startOver() {
    forgetDraft(props.file.fileId)
    lastReview = null
    for (const name of Object.keys(values)) delete values[name]
    for (const map of [drafted, answered, wordsOf, confirmed, asked]) map.clear()
    news.value = []
    usedAi.value = isKept.value = aiFailed.value = saveFailed.value = false
    step.value = 'choose'
}

async function load() {
    try {
        const { data } = await axios.get(generateUrl('/apps/scribe/api/templates'))
        templates.value = data.templates
        // Most people use the same template every time
        const last = readLastTemplate()
        templateId.value = (data.templates.find(({ id }) => id === last) ?? data.templates[0]).id
        hasAi.value = data.hasAi
        if (!restoreDraft()) step.value = 'choose'
    } catch (err) {
        error('Could not load templates', err)
        step.value = 'failed'
    }
}
load()

/** Checked by people already, so the AI is not asked for it */
const notesFor = ({ note }) => transcript.notes[note]
/** What of it goes to the AI as right. Not an entry that may no longer hold: then the outdated one would count more than what was said. */
function certainNotes() {
    const uncertain = props.changes.map(({ note }) => lineOf(note))
    return Object.fromEntries(Object.entries(transcript.notes).map(([kind, lines]) => [kind, lines.filter(line => !uncertain.includes(line))]).filter(([, lines]) => lines.length))
}
const keyOf = ({ note }) => `${note.kind} ${note.at} ${lineOf(note)}`
/** Hints somebody has settled here stay in their place: key → { change, field, height } */
const settledHere = reactive(new Map())
/** @returns {Array<{change: object, isOpen: boolean, height?: number}>} what was settled later about the entries in this section */
function laterIn(field) {
    if (!field.note) return []
    const lines = (values[field.name] ?? '').split('\n').map(line => line.trim())
    const open = props.changes.filter(change => change.note.kind === field.note && !settledHere.has(keyOf(change)) && lines.includes(lineOf(change.note)))
    return [
        ...open.map(change => ({ change, isOpen: true })),
        ...[...settledHere.values()].filter(({ change }) => change.note.kind === field.note).map(({ change, height }) => ({ change, height, isOpen: false })),
    ].sort((a, b) => a.change.note.at - b.change.note.at)
}
function settleHere(change) {
    const element = findLater(change)
    // The form is much higher than what takes its place
    settledHere.set(keyOf(change), { change, height: correcting.value?.key === keyOf(change) ? correcting.value.height : element?.offsetHeight ?? 0 })
}
/** { key, height }: the hint whose form is open, and how high it was */
const correcting = shallowRef(null)
const talkers = transcript.participants.filter(name => !isUnnamed(name)).map(name => ({ name }))
const findLater = (change) => [...content.value?.querySelectorAll('[data-later]') ?? []].find(({ dataset }) => dataset.later === keyOf(change))
/** Whoever works without a mouse goes on there */
async function closeForm(change) {
    correcting.value = null
    await nextTick()
    focusOn(findLater(change)?.querySelector('button, [tabindex]'))
}
/** In the draft and in the overview, so that it stands there once and as it is now. @param {object|null} typed as somebody has saved it in the form, null: it was dropped */
function settle(change, { name, note: kind }, typed) {
    const { note } = change
    const [before, after] = [note, typed].map(entry => entry && lineOf(entry))
    // Typed as it was: then the entry is right
    if (after === before) {
        leaveEntry(change)
        return closeForm(change)
    }
    settleHere(change)
    const swap = lines => lines.flatMap(line => line.trim() !== before ? [line] : after === null || lines.includes(after) ? [] : [after])
    values[name] = swap(values[name].split('\n')).join('\n')
    transcript.notes[kind] = swap(transcript.notes[kind])
    if (!typed) return emit('remove', note)
    emit('correct', note, typed)
    closeForm(change)
}
function leaveEntry(change) {
    settleHere(change)
    emit('leave', change.note)
}
/** Entries of the overview without a section. Nobody would notice that they are missing. */
const homeless = computed(() => KINDS
    .filter(kind => transcript.notes[kind] && !fields.value.some(({ note }) => note === kind))
    .map(kind => ({ kind, texts: transcript.notes[kind] })))

/** The AI gets to know what people have written down, and shall not list it again. Small models do so all the same, and it stood in the minutes twice. */
function dropRepeated(text, { note }) {
    if (!note) return text // whoever asks for something gets the answer
    const texts = fields.value.flatMap(field => notesFor(field) ?? [])
    return text.split('\n').filter(line => !isRepeatedFrom(texts, line)).join('\n')
}

/** Decisions, tasks and the like stand in single lines, each with what was said about it */
const isDraftList = (field) => drafted.has(field.name) && !isProse(field, drafted.get(field.name))
/** Only needed for a draft, and a long transcript takes a moment to read */
let evidence = null
const getEvidence = () => (evidence ??= createEvidence(transcript.body))
/**
 * The AI has written in another language than the people spoke: the template asks for it, or a small model did it by itself. Then nothing
 * of what was said can be found by its words, and every line would be marked. Decided for the whole draft, as the AI has written it.
 */
const isTranslated = computed(() => isDraftInOther(shownFields.value.filter(isDraftList).map(({ name }) => drafted.get(name)), spokenLanguage))
/** How to read the draft, said once and not at every line */
const readingHint = computed(() => {
    if (isTranslated.value) return t('scribe', 'This draft is in another language than the conversation, so Scribe cannot show for every line what was said about it. Please compare the draft with the text.')
    return shownFields.value.some(isDraftList) ? t('scribe', 'So please compare the lines with the quotes below them, also those without a mark. The quotes do not go into the document.') : t('scribe', 'So please read the draft before you create the document.')
})
/** What is the same in every language: names, and the days, times and amounts of a line. Only where one of them really was said. */
function findAcross(words, field) {
    const passages = evidence.find(words, field.note)
    const values = listValues(words)
    return passages.length ? passages : evidence.findNumbers(words).filter(({ text }) => values.some(value => isValueIn(value, text)))
}
/** What whoever checks a line needs, see DraftLines */
function checkLine(line, field) {
    const evidence = getEvidence()
    const words = originalOf(line)
    if (isTranslated.value) {
        return { passages: findAcross(words, field), isMissing: false, warning: doubtText(findDoubts(words, field)), objection: '' }
    }
    const { participants } = transcript
    const passages = evidence.find(words, field.note)
    const contradiction = findContradiction(words, field.note, passages, participants) ?? evidence.findOtherValue(words, field.note)
    const corrected = correctLine(words, contradiction, passages, participants)
    const doubts = findDoubts(words, field)
    const isMissing = !passages.length && evidence.isReliable
    return {
        passages,
        isMissing,
        nearest: isMissing ? evidence.findNearest(words, field.note) : [],
        warning: doubtText(doubts),
        // "18. Jänner" and "Jänner" are the same mistake
        covers: contradiction?.type === 'date' && !doubts.foreign.length && doubts.numbers.every(number => number.includes(contradiction.written)),
        objection: contradiction ? contradictionText(contradiction) : '',
        fix: corrected && { said: contradiction.said, line: dateLines(corrected, field) },
        isNoDecision: ['told', 'no'].includes(contradiction?.type),
        isOpen: ['open', 'proposal'].includes(contradiction?.type),
    }
}

const openField = computed(() => shownFields.value.find(({ note }) => note === 'question'))
/** As a question and without a person: among the open points, a proposal must not read like a decision */
const openPointOf = (line) => toQuestion(splitPerson(line, transcript.participants).text, transcript.participants)
function moveToOpen(line) {
    const { name } = openField.value
    values[name] = [values[name]?.trim(), openPointOf(line)].filter(Boolean).join('\n')
}
function takeBack(line) {
    const { name } = openField.value
    const lines = values[name].split('\n')
    // Whoever has changed it there means it, then both stay
    const place = lines.lastIndexOf(openPointOf(line))
    values[name] = lines.filter((_, i) => i !== place).join('\n')
}
/** Texts of the AI → what was said about their numbers. It stays while somebody corrects the text: that is what they go by. */
const numbersIn = new Map()
function numbersOf(field) {
    const text = drafted.get(field.name)
    if (!text || isDraftList(field)) return []
    if (!numbersIn.has(text)) numbersIn.set(text, getEvidence().findNumbers(originalOf(text)))
    return numbersIn.get(text)
}
/** Lines that were marked, and somebody finds them right */
const confirmed = reactive(new Set())
/** How many lines of each section still have to be checked */
const marks = reactive({})
const markCount = computed(() => shownFields.value.reduce((sum, field) => sum + (isDraftList(field) ? marks[field.name] ?? 0 : Number(doubt(field) !== '')) + laterIn(field).filter(({ isOpen }) => isOpen).length, 0))
/** The text field somebody was in last: the button that leads to the next mark takes the focus away from it */
let lastField = null
function remember({ target }) {
    if (!target.matches('textarea')) return
    lastField = target
    isAsking.value = false
}
function goToNextMark() {
    const marked = [...content.value.querySelectorAll('[data-marked]')].map(element => element.querySelector('textarea'))
    const next = marked.find(field => lastField && lastField.compareDocumentPosition(field) === Node.DOCUMENT_POSITION_FOLLOWING) ?? marked[0]
    next.focus({ preventScroll: true })
    next.closest('[data-marked]').scrollIntoView?.({ block: 'center' })
    markElement(next)
}

/** What in a text of the AI cannot come from the conversation. It goes once somebody has corrected it, or finds it right. */
const doubt = (field) => drafted.has(field.name) && !confirmed.has(drafted.get(field.name)) ? doubtText(findDoubts(values[field.name] ?? '', field)) : ''
/** Then the place stays, as with the lines of a list */
const hadDoubt = (field) => drafted.has(field.name) && !isDraftList(field) && doubtText(findDoubts(drafted.get(field.name), field)) !== ''
function findDoubts(text, field) {
    const [foreign, numbers] = [findForeignWords, findNewNumbers].map((find) => {
        // Whoever types a number knows why
        const ofAi = find(originalOf(drafted.get(field.name)), knownText)
        return ofAi.length ? find(text, knownText).filter(word => ofAi.includes(word)) : []
    })
    return { foreign, numbers }
}
/** What stands there, not who is to blame: "Nobody has said this" sounded as if the system was broken */
function doubtText({ foreign, numbers }) {
    const list = (words) => ({ words: words.slice(0, 3).join(', ') })
    if (foreign.length) return t('scribe', '“{words}” is written in the letters of another script.', list(foreign), undefined, plain)
    return numbers.length ? t('scribe', '“{words}” could not be found in the conversation.', list(numbers), undefined, plain) : ''
}
function helperText(field) {
    if (notesFor(field)) return t('scribe', 'From the overview.')
    if (field.kind === 'notes') return t('scribe', 'Write down here yourself what else is important.')
    if (numbersOf(field).length) return t('scribe', 'There is no quote for the whole text. This was said about its numbers:')
    if (drafted.has(field.name) && shownFields.value.some(isDraftList)) return t('scribe', 'This puts several places together, so there is no passage below it.')
    return asked.has(field.name) && !drafted.has(field.name) ? t('scribe', 'The AI found nothing about this.') : ''
}

const titleField = computed(() => fields.value.find(({ fact }) => fact === 'title'))
/** Of the transcript, but without the day if that stands in a field of its own */
const ownTitle = computed(() => fields.value.some(({ fact }) => fact === 'date') ? titleAlone(props.title, transcript.date) : props.title)

/** The instruction only counts if the AI was asked */
const sourceOf = (field) => notesFor(field) ? field.note : field.instruction

/** Texts that also fit the next template are kept, with the corrections made to them */
function chooseAnother() {
    lastReview = step.value === 'review' ? describeDraft() : null
    for (const field of fields.value) if (values[field.name]) answered.set(field.name, sourceOf(field))
    // The next one may have no place for the day
    if (titleField.value && values[titleField.value.name]?.trim() === ownTitle.value) delete values[titleField.value.name]
    aiFailed.value = false
    saveFailed.value = false
    step.value = 'choose'
}

function dropUnfitting() {
    for (const field of fields.value) {
        const { name } = field
        if (answered.has(name) && answered.get(name) !== sourceOf(field)) {
            delete values[name]
            drafted.delete(name)
            answered.delete(name)
        }
    }
}

function showReview() {
    dropUnfitting()
    const facts = {
        title: ownTitle.value,
        date: transcript.date,
        time: [transcript.start, transcript.end].filter(Boolean).join(' – '),
        start: transcript.start,
        end: transcript.end,
        duration: durationText(transcript.seconds),
        agenda: transcript.agenda.join('\n'),
        participants: transcript.participants.join(', '),
        transcript: transcript.body,
    }
    for (const field of fields.value) values[field.name] ??= notesFor(field)?.join('\n') ?? facts[field.fact] ?? ''
    isEmpty.value = hasAi.value && !usedAi.value && fields.value.some(({ kind }) => kind === 'ai') && !fields.value.some(field => field.kind === 'ai' && values[field.name])
    step.value = 'review'
}

const LETTERS_PER_ROW = 95
/** Long lines wrap, so count what they need */
function rowsFor(text) {
    const rows = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / LETTERS_PER_ROW)), 0)
    return Math.min(12, Math.max(3, rows + 1))
}
/** A field only grows. Otherwise everything below moves up when somebody shortens a text, and they go on in the wrong one. */
const rows = reactive({})
watch(values, () => {
    for (const [name, text] of Object.entries(values)) rows[name] = Math.max(rows[name] ?? 0, rowsFor(text))
}, { immediate: true })

// Draft with AI
let controller = null
const doneCount = ref(0)
const taskCount = ref(1)

async function draft() {
    dropUnfitting()
    // Whoever has emptied a section does not want it again
    const sections = fields.value.filter(field => field.kind === 'ai' && !notesFor(field) && !values[field.name] && !drafted.has(field.name))
    if (!sections.length) return showReview()
    controller = new AbortController()
    const { signal } = controller
    const run = async (prompt) => {
        const answer = await runTextTask(prompt, { signal })
        doneCount.value++
        return answer
    }
    const known = certainNotes()
    const parts = splitText(transcript.body)
    doneCount.value = 0
    taskCount.value = parts.length > 1 ? parts.length + 1 : 1
    step.value = 'working'
    try {
        let answers = await Promise.all(parts.map(part => run(buildPrompt(sections, part, known, spokenLanguage))))
        if (answers.length > 1) answers = [await run(buildMergePrompt(sections, answers, known, spokenLanguage))]
        parseAnswer(answers[0], sections, transcript.participants).forEach((text, i) => {
            const { name } = sections[i]
            values[name] = dateLines(dropRepeated(text, sections[i]), sections[i])
            asked.add(name)
            if (values[name]) drafted.set(name, values[name])
        })
        usedAi.value = drafted.size > 0
        aiFailed.value = !usedAi.value
    } catch (err) {
        if (signal.aborted) return
        controller.abort() // stop the other parts
        error('AI draft failed', err)
        aiFailed.value = true
    }
    showReview()
}

function cancelDraft() {
    controller.abort()
    showReview()
}

const templateName = () => templates.value.find(({ id }) => id === templateId.value).name
function documentName() {
    // Somebody may have given the minutes another title than the transcript. Otherwise the file keeps the day: there may be one for every week.
    const written = values[titleField.value?.name]?.trim()
    const title = !written || written === ownTitle.value ? props.title : written
    // "Protokoll Protokoll der Vorstandssitzung"
    if (new RegExp(`^${t('scribe', 'Minutes')}(?!\\p{L})`, 'iu').test(title)) return templates.value.length > 1 ? `${title} (${templateName()})` : title
    const names = { title, template: templateName() }
    return templates.value.length > 1
        ? t('scribe', 'Minutes {title} ({template})', names, undefined, plain)
        : t('scribe', 'Minutes {title}', names, undefined, plain)
}

/** Somebody has pressed the button for the document although not everything is checked. Two of three test persons had overlooked something. */
const isAsking = ref(false)
const showNext = ref(null)
async function create() {
    if (!markCount.value) return save()
    isAsking.value = true
    await nextTick()
    showNext.value?.$el.focus()
}

/** The last try nobody has answered. The same document again has the same mark, and by it the server knows whether it has made it already. */
let pending = null
async function save() {
    isAsking.value = false
    isSaving.value = true
    saveFailed.value = false
    const wanted = {
        fileId: props.file.fileId,
        template: templateId.value,
        name: toFileName(documentName()),
        // An empty bullet point looks like a mistake
        values: Object.fromEntries(fields.value.map(({ name }) => [name, values[name].trim() || '–'])),
    }
    const content = JSON.stringify(wanted)
    if (pending?.content !== content) pending = { content, attempt: newKey() }
    try {
        const { data } = await axios.post(generateUrl('/apps/scribe/api/minutes'), { ...wanted, attempt: pending.attempt })
        pending = null
        document.value = data
        isInChat.value = shareFailed.value = false
        storeLastTemplate()
        forgetDraft(props.file.fileId)
        step.value = 'done'
    } catch (err) {
        error('Could not create minutes', err)
        saveFailed.value = true
    } finally {
        isSaving.value = false
    }
}

// Minutes of a call in Talk can go into its conversation. Never by themselves: they may still be a draft.
const isInChat = ref(false)
const isSharing = ref(false)
const shareFailed = ref(false)
const canPost = computed(() => Boolean(document.value?.conversation) && !isInChat.value)

async function shareInChat() {
    isSharing.value = true
    shareFailed.value = false
    const { path, conversation } = document.value
    const { date } = transcript
    try {
        await shareWithConversation(path, {
            token: conversation.token,
            message: date ? t('scribe', 'Minutes of the call on {date}', { date }) : t('scribe', 'Minutes of the call'),
        })
        isInChat.value = true
    } catch (err) {
        error('Could not post the minutes', err)
        shareFailed.value = true
    } finally {
        isSharing.value = false
    }
}

function close() {
    const draft = step.value === 'review' ? describeDraft() : ['choose', 'working'].includes(step.value) ? lastReview : null
    if (draft) keepDraft(props.file.fileId, saidText, draft)
    emit('close')
}

/** NcModal does not listen while somebody is in a field. The draft stays, so nothing gets lost. An open list has closed first. */
function leaveField(event) {
    if (event.isComposing || event.defaultPrevented || !event.target.closest('input, textarea, select')) return
    event.stopPropagation()
    close()
}

/** For whoever takes the dialog away: only this keeps the draft */
defineExpose({ close })

onBeforeUnmount(() => controller?.abort())
</script>

<style scoped>
/* The component has a fixed height and would cover the next field */
.minutes__field :deep(.textarea__main-wrapper),
.minutes__field :deep(.textarea__input) {
    height: auto;
}
.minutes:focus-visible {
    outline: none;
}
.minutes {
    display: flex;
    flex-direction: column;
    gap: 16px;
    min-height: 160px;
    padding: 4px 4px 16px;
}
/* Only with the keyboard: every step begins here, and whoever has no mouse has to see where they are */
.minutes:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px; /* the dialog cuts off whatever is outside */
    border-radius: var(--border-radius-element, 8px);
}
.minutes fieldset {
    margin: 0;
    padding: 0;
    border: 0;
}
.minutes legend {
    margin-bottom: 4px;
    font-weight: 600;
}
.minutes__later {
    margin: 6px 0 0;
    overflow-wrap: anywhere;
}
.minutes__hint {
    color: var(--color-text-maxcontrast);
}
.minutes__name {
    margin-top: 6px;
}
.minutes__numbers {
    padding-inline: 12px;
}
.minutes__check {
    margin-inline: 12px;
    font-size: var(--font-size-small, 13px);
}
.minutes__ask {
    margin: 0;
    align-self: center;
    font-weight: 600;
}
.minutes__kind {
    margin-block: 8px 0;
    font-weight: 600;
}
.minutes__entries {
    padding-inline-start: 20px;
    list-style: disc;
}
.minutes__result {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
}
.minutes__done {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
}
.minutes__working,
.minutes__working > [role=status] {
    display: flex;
    flex-direction: column;
    gap: 8px;
}
.minutes__working {
    margin: auto 0;
}
</style>
