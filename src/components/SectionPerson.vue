<template>
    <!-- shift-cross-axis: in a small window it lies over the name, otherwise it would end outside -->
    <NcPopover
        v-if="section"
        :key="section.start"
        :shown="true"
        :triggers="[]"
        popup-role="dialog"
        placement="bottom-start"
        shift-cross-axis
        @update:shown="isShown => isShown || close()">
        <!-- It opens at the name in the text, which belongs to the editor -->
        <template #trigger><span class="section-person__anchor" :style="place" /></template>
        <PersonForm
            ref="form"
            class="section-person"
            :class="{ 'section-person--steady': isGoingThrough }"
            :label="t('scribe', 'Who said this?')"
            :people="others"
            :voice="canBeMe && (isGoingThrough || !isMe) ? section.name : null"
            :is-me="isMe"
            @submit="(name, user) => assign({ name, userId: user?.id ?? null })"
            @cancel="close"
            @focusin="focusName">
            <p ref="quoteBox" class="section-person__quote" :style="quoteHeight && { minHeight: `${quoteHeight}px` }"><q>{{ quote }}</q></p>
            <div class="section-person__scope">
                <fieldset v-if="count > 1 || cuts.length">
                    <legend class="hidden-visually">{{ t('scribe', 'Where to change the name') }}</legend>
                    <label><input v-model="scope" type="radio" value="here">{{ t('scribe', 'Only here') }}</label>
                    <label v-if="count > 1"><input v-model="scope" type="radio" value="all">{{ t('scribe', 'Everywhere this voice stands ({count})', { count }) }}</label>
                    <!-- Two voices were taken for one: somebody else has said the end of it -->
                    <label v-if="cuts.length === 1"><input v-model="scope" type="radio" value="rest">{{ t('scribe', 'From “{words}” on', { words: firstWords(rest) }, undefined, plain) }}</label>
                    <div v-else-if="cuts.length" class="section-person__rest">
                        <label><input v-model="scope" type="radio" value="rest">{{ t('scribe', 'Only from this sentence on:') }}</label>
                        <select v-model="rest" :aria-label="t('scribe', 'From which sentence on')" @change="scope = 'rest'">
                            <option v-for="cut in cuts" :key="cut.rest" :value="cut.rest">{{ firstWords(cut.rest) }}</option>
                        </select>
                    </div>
                </fieldset>
            </div>
            <div v-if="isGoingThrough" class="section-person__steps">
                <span role="status">{{ t('scribe', '{current} of {total}', { current: section.index + 1, total: section.total }) }}</span>
                <NcButton v-if="previous >= 0" variant="tertiary" @click="show(previous)">{{ t('scribe', 'Previous') }}</NcButton>
                <NcButton v-if="next >= 0" variant="tertiary" @click="show(next)">{{ t('scribe', 'Next') }}</NcButton>
            </div>
        </PersonForm>
    </NcPopover>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcPopover } from '@nextcloud/vue'
import PersonForm from './PersonForm.vue'
import { currentPerson } from '../utils/currentPerson.js'
import { isSamePerson, isUnnamed, listChoices } from '../utils/overview.js'
import { splitSentences } from '../utils/sections.js'
import { shorten } from '../utils/shorten.js'
import { clearMark, markSection } from '../utils/showPassage.js'
import { personKey } from '../utils/transcriptDocument.js'
import { offerUndo, tell, tellError } from '../utils/tell.js'

/**
 * A sentence stands under the wrong name: voices are taken for somebody else now and then. Whoever clicks a name in the
 * text can say who it was, for this section or for everything of this voice. Without a mouse, open() does the same and
 * leads from one section to the next.
 */
const props = defineProps({
    /** Element around the text editor */
    document: { type: Object, required: true },
    /** Sections of the open transcript, see listSections() */
    getSections: { type: Function, required: true },
    /** (section) => its heading on the page */
    getElement: { type: Function, required: true },
    /** () => index of the section with the cursor, -1 without */
    getCurrent: { type: Function, required: true },
    /** (section) => from where on it can have been somebody else, see listCuts() */
    getCuts: { type: Function, required: true },
    /** (key, person, only) => a function that takes it back, or null */
    namePerson: { type: Function, required: true },
    /** Everybody with a name who was entered for this recording: [{ name, userId }]. Some of them have not been heard yet. */
    known: { type: Array, default: () => [] },
    /** False while a better text is on its way, which would not replace a changed one */
    canName: { type: Boolean, default: true },
    /** Not after reading along, or if somebody may only read it */
    canBeMe: { type: Boolean, default: true },
    /** The document is closed for a moment and opened anew */
    isAway: { type: Boolean, default: false },
    /** Not during a recording: the text goes on growing, and undo would take away its end */
    canUndo: { type: Boolean, default: true },
})

/**
 * The popover puts the cursor on the first choice. Then a typed name went nowhere, and the space bar changed the choice. Its event
 * "after-show" waits for the end of an animation, and there is none for whoever has asked for less motion.
 */
const form = ref(null)
let isOpening = false
function focusName() {
    if (!isOpening) return
    isOpening = false
    // It focuses the choice twice in a row
    setTimeout(() => form.value?.$el?.querySelector?.('input:not([type=radio])')?.focus())
}
/** Everybody has a name now, see openUnnamed() */
const emit = defineEmits(['done'])

const MAX_QUOTE = 130
const MAX_SENTENCE = 60
const plain = { escape: false, sanitize: false } // Vue escapes text itself

/** { ...section, index, total, all }, null if nothing is open */
const section = shallowRef(null)
const people = shallowRef([]) // everybody in the transcript
const place = shallowRef({})
const count = ref(1) // sections of this voice
const scope = ref('here') // 'here' | 'rest' | 'all'
const cuts = shallowRef([])
const rest = ref('') // from there on, if that is the scope
const isGoingThrough = ref(false)

/** Going through: only voices without a name, or everybody */
const isUnnamedOnly = ref(false)
const isWanted = ({ name }) => !isUnnamedOnly.value || isUnnamed(name)
const previous = computed(() => section.value.all.findLastIndex((other, i) => i < section.value.index && isWanted(other)))
const next = computed(() => section.value.all.findIndex((other, i) => i > section.value.index && isWanted(other)))

const me = currentPerson()
const isMe = computed(() => me !== null && isSamePerson(section.value, me))
const others = computed(() => {
    const isCurrent = person => isSamePerson(section.value, person)
    // Whoever goes from one to the next can confirm a name as well
    if (!isGoingThrough.value || isUnnamedOnly.value) return people.value.filter(person => !isCurrent(person))
    return people.value.map(person => isCurrent(person) ? { ...person, detail: t('scribe', 'stands here now') } : person)
})
/** What gets another name */
const quote = computed(() => shorten(scope.value === 'rest' ? rest.value : section.value.text, MAX_QUOTE))
/** The form does not become smaller with a shorter one: the names would move away from under the mouse */
const quoteBox = ref(null)
const quoteHeight = ref(0)
watch([scope, rest], () => { quoteHeight.value = Math.max(quoteHeight.value, quoteBox.value?.offsetHeight ?? 0) })
/** The sentence with which it begins, and the next one if the same sentence stands there twice: "Auf Wiedersehen!" */
function firstWords(text) {
    const [first, second = ''] = splitSentences(text)
    const isAlone = cuts.value.filter(cut => splitSentences(cut.rest)[0] === first).length < 2
    return shorten(isAlone ? first : `${first} ${second}`.trim(), MAX_SENTENCE)
}

/** Everybody stays in their place from section to section, otherwise the next click hits somebody else */
function listSteady(found) {
    const isThere = (list, { key }) => list.some(other => other.key === key)
    const before = people.value.filter(person => !isUnnamed(person.name) || isThere(found, person))
    return [...before, ...found.filter(person => !isThere(before, person))].sort((a, b) => isUnnamed(a.name) - isUnnamed(b.name))
}

function show(index) {
    const all = props.getSections()
    const found = all[index]
    const element = found && props.getElement(found)
    if (!element) return close()
    if (isGoingThrough.value) {
        element.scrollIntoView({ block: 'center' })
        // Until the next one: whoever types a name still wants to see whom it is for
        markSection(element, { isHeld: true })
    }
    const { left, top, width, height } = (element.querySelector('strong, b, .mention') ?? element).getBoundingClientRect()
    place.value = { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` }
    people.value = listSteady(listChoices(all, props.known))
    count.value = all.filter(({ key }) => key === found.key).length
    // "Person 3" is a voice, and its name belongs to everything it has said
    scope.value = isUnnamed(found.name) ? 'all' : 'here'
    cuts.value = props.getCuts(found)
    // Whoever has put the cursor somewhere means this sentence
    rest.value = (cuts.value.find(({ isAtCursor }) => isAtCursor) ?? cuts.value[0])?.rest ?? ''
    isOpening = true
    section.value = { ...found, index, total: all.length, all }
}

/** Most people correct more than one name, and look for the next one right away */
const NEXT_MS = 4000
let closedAt = 0
function close() {
    if (section.value && isGoingThrough.value) clearMark()
    section.value = null
    quoteHeight.value = 0
    closedAt = Date.now()
}

function assign(person) {
    const { key, start, end, name } = section.value
    const isRest = scope.value === 'rest'
    const isAll = scope.value === 'all'
    if (personKey(person) !== key) {
        const takeBack = props.namePerson(key, person, isAll ? null : { start, end, rest: isRest ? rest.value : undefined })
        if (!takeBack) {
            tellError(t('scribe', 'The name could not be changed.'))
            return close()
        }
        const message = isAll && count.value > 1
            ? t('scribe', '{old} is now {name}', { old: name, name: person.name }, undefined, plain)
            : t('scribe', 'This was said by {name} now', { name: person.name }, undefined, plain)
        if (!props.canUndo) tell(message)
        else {
            offerUndo(message, () => {
                if (!takeBack()) tellError(t('scribe', 'The text has been changed since. Use undo in the text instead.'))
            })
        }
    }
    if (!isGoingThrough.value) return close()
    // The section may have been joined with the one before
    const following = props.getSections().findIndex(other => isWanted(other) && (isUnnamedOnly.value || other.start > start))
    if (following >= 0) return show(following)
    close()
    if (isUnnamedOnly.value) emit('done')
}

/** Only the name: whoever clicks the times or the text wants to write there. @returns {number} the section, -1 for anything else */
function sectionOf(target) {
    if (!props.canName) return -1
    const index = props.getSections().findIndex(found => props.getElement(found)?.contains(target))
    return index >= 0 && target !== props.getElement(props.getSections()[index]) && !target.closest('em, i') ? index : -1
}
function onClick({ target }) {
    const index = sectionOf(target)
    if (index < 0) return
    // The form goes there before it closes here, and nobody else would take this mark away
    if (section.value && isGoingThrough.value) clearMark()
    isGoingThrough.value = false
    people.value = []
    show(index)
}
/** Text puts the cursor at the end of every document it opens. It only says something once somebody has been there. */
let hasBeenInText = false
/** Whoever only passes the text with Tab has not been there */
const PASSING = ['Tab', 'Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'Escape']
function onKey({ key }) {
    if (!PASSING.includes(key)) hasBeenInText = true
}
// With a new title or the more accurate text it is opened anew, and the cursor is at the end again
watch(() => props.isAway, (is) => { if (is) hasBeenInText = false }, { flush: 'sync' })
/** The cursor stays away from the name. Behind the "@", Text would open its own list of people beside the form. */
function onPress(event) {
    if (sectionOf(event.target) >= 0) event.preventDefault()
    else hasBeenInText = true
}
// Before the editor gets it
onMounted(() => {
    props.document.addEventListener('mousedown', onPress, true)
    props.document.addEventListener('keydown', onKey, true)
    props.document.addEventListener('click', onClick)
})
onBeforeUnmount(() => {
    if (section.value && isGoingThrough.value) clearMark()
    props.document.removeEventListener('mousedown', onPress, true)
    props.document.removeEventListener('keydown', onKey, true)
    props.document.removeEventListener('click', onClick)
})

defineExpose({
    /** The text has to hold still, also a moment after the form: otherwise the next click hits another name */
    isInUse: () => section.value !== null || Date.now() - closedAt < NEXT_MS,
    /** Without a mouse: begin at the section with the cursor, otherwise at the first voice without a name. That is what most people come for. */
    open() {
        isGoingThrough.value = true
        isUnnamedOnly.value = false
        people.value = []
        const current = hasBeenInText ? props.getCurrent() : -1
        show(current >= 0 ? current : Math.max(0, props.getSections().findIndex(({ name }) => isUnnamed(name))))
    },
    /** Once to every voice without a name */
    openUnnamed() {
        isGoingThrough.value = isUnnamedOnly.value = true
        people.value = []
        show(props.getSections().findIndex(isWanted))
    },
})
</script>

<style scoped>
.section-person__anchor {
    position: fixed;
    pointer-events: none;
}
.section-person {
    --list-height: min(180px, 24vh);
    width: min(440px, 90vw);
    /* Nextcloud's bar at the top, and a little space */
    max-height: calc(100vh - 80px);
    overflow-y: auto;
}
.section-person__quote {
    margin: 0;
    color: var(--color-text-maxcontrast);
    overflow-wrap: anywhere;
}
/* Quotation marks of the language; Nextcloud resets them */
q {
    quotes: auto;
}
q::before {
    content: open-quote;
}
q::after {
    content: close-quote;
}
fieldset {
    display: flex;
    flex-wrap: wrap;
    gap: 0 16px;
    min-width: 0; /* browsers make it as wide as the longest sentence */
    margin: 0;
    padding: 0;
    border: 0;
}
fieldset label {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    font-weight: normal;
}
fieldset input {
    width: auto;
    min-height: 0;
    margin: 0;
}
.section-person__rest {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 8px;
    width: 100%;
}
.section-person__rest select {
    flex: 1 1 140px;
    min-width: 0; /* a long sentence would make the dialog wider */
    max-width: 100%;
    margin: 0;
}
/* The names stay in their place, whatever the next section offers */
.section-person--steady .section-person__quote {
    display: -webkit-box;
    height: 3lh;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
}
.section-person--steady .section-person__scope {
    min-height: 68px;
}
/* Enlarged pages: the names to choose from have to be in sight */
@media (max-height: 500px) {
    .section-person__quote {
        display: -webkit-box;
        overflow: hidden;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
    }
    .section-person--steady .section-person__quote {
        height: 2lh;
        -webkit-line-clamp: 2;
    }
}
.section-person__steps {
    display: flex;
    align-items: center;
    gap: 4px;
}
.section-person__steps > :first-child {
    margin-inline-end: auto;
    color: var(--color-text-maxcontrast);
}
</style>
