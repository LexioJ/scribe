<template>
    <!-- It opens at the name in the text, which belongs to the editor. The popover goes by the box around its trigger, so that one lies there. -->
    <div v-if="shown" :key="shown.key" class="person-card__anchor" :style="place">
        <NcPopover
            :shown="true"
            :triggers="[]"
            popup-role="dialog"
            placement="bottom-start"
            :shift-cross-axis="isLow"
            no-focus-trap
            @update:shown="isShown => isShown || close()">
            <template #trigger><span /></template>
            <section ref="card" class="person-card" tabindex="-1" :aria-label="name" @keydown="onCardKey">
                <header>
                    <PersonAvatar :name="name" :user-id="shown.userId" :size="48" />
                    <div>
                        <strong>{{ name }}</strong>
                        <!-- Its line is there from the beginning, see PersonLinks -->
                        <span class="person-card__role">{{ profile ? roleOf(profile) : '' }}</span>
                    </div>
                    <NcButton variant="tertiary" :aria-label="t('scribe', 'Close')" :title="t('scribe', 'Close')" @click="close(true)">
                        <template #icon><CloseIcon :size="20" /></template>
                    </NcButton>
                </header>
                <PersonLinks :user-id="shown.userId" @profile="profile = $event" />
                <div class="person-card__own">
                    <button v-if="theirs.length" type="button" @click="showTasks">
                        {{ theirs.length > 1 ? t('scribe', '{count} tasks in this transcript', { count: theirs.length }) : t('scribe', 'One task in this transcript') }}
                    </button>
                    <button v-if="hasMore" type="button" @click="goOn">{{ t('scribe', 'Next place in this transcript') }}</button>
                    <button v-if="canForget" type="button" @click="forget">{{ t('scribe', 'Not meant: keep only the name') }}</button>
                </div>
            </section>
        </NcPopover>
    </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcPopover } from '@nextcloud/vue'
import CloseIcon from 'vue-material-design-icons/Close.vue'
import PersonAvatar from './PersonAvatar.vue'
import PersonLinks from './PersonLinks.vue'
import { findAccount } from '../utils/accounts.js'
import { roleOf } from '../utils/profile.js'
import { offerUndo, tellError } from '../utils/tell.js'

/**
 * Who that is, behind a name in the text. With the mouse a click on the name; with the cursor beside it Alt and Enter, as for links
 * in other editors: a mention is one piece, and the cursor never stands in it. Headings have a form of their own, see SectionPerson.
 *
 * It has no number of what somebody has said: counting that would be monitoring.
 */
const props = defineProps({
    /** Element around the text editor */
    document: { type: Object, required: true },
    /** (element) => { userId, name, pos, isHeading, isSaid, element }, null if it is no account. Without an element: beside the cursor */
    getMention: { type: Function, required: true },
    /** (userId, pos) => goes to the next place, false if there is none */
    showNext: { type: Function, default: null },
    /** (userId) => how many places there are */
    countPlaces: { type: Function, default: () => 0 },
    /** (pos) => a function that takes it back, or null if it did not work. Without it the text cannot be changed. */
    forgetMention: { type: Function, default: null },
    /** Back to the cursor in the text */
    focusText: { type: Function, required: true },
    /** Accepted entries of the overview */
    notes: { type: Array, default: () => [] },
    /** Everybody who takes part: [{ name, user }] */
    people: { type: Array, default: () => [] },
    /** A click on a name above a section opens the form there */
    hasForm: { type: Boolean, default: true },
})
/** tasks: with their entries. heading: the name above a section, for the form there */
const emit = defineEmits(['tasks', 'heading'])

const plain = { escape: false, sanitize: false }
const shown = shallowRef(null)
const profile = shallowRef(null)
const place = shallowRef({})
/** Then it may lie over the name, otherwise it would end outside. Everywhere else it opens above or below. */
const isLow = ref(false)
const LOW_PX = 700
const card = ref(null)
let isWithKeys = false
/** The popover closes by itself with every click elsewhere, also on the same name, and before this page gets to know about it */
let closed = { pos: -1, at: 0 }
const SAME_CLICK_MS = 300
let count = 0

/** Only the first name stands in the text */
const name = computed(() => props.people.find(({ user }) => user?.id === shown.value.userId)?.name ?? (profile.value?.name || shown.value.name))
const theirs = computed(() => props.notes.filter(({ kind, person, userId = null }) => kind === 'task' && person !== ''
    && (userId ?? findAccount(person, props.people).userId) === shown.value.userId))
const hasMore = computed(() => props.showNext !== null && props.countPlaces(shown.value.userId) > 1)
const canForget = computed(() => props.forgetMention !== null && shown.value.isSaid)

async function open(mention, withKeys) {
    const { left, top, width, height } = mention.element.getBoundingClientRect()
    place.value = { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` }
    profile.value = null
    isLow.value = window.innerHeight < LOW_PX
    isWithKeys = withKeys
    shown.value = { ...mention, key: ++count }
    if (withKeys) await focusCard()
}
/** As long as the popover looks for its place nothing in it can get the focus */
const PLACE_MS = 1000
async function focusCard() {
    const own = shown.value
    for (const begun = Date.now(); shown.value === own && Date.now() - begun < PLACE_MS;) {
        card.value?.focus({ preventScroll: true })
        if (card.value && document.activeElement === card.value) return
        await new Promise(resolve => setTimeout(resolve, 20))
    }
}
/** @param {boolean} isBack whoever works without the mouse goes on in the text */
function close(isBack = false) {
    if (!shown.value) return
    closed = { pos: shown.value.pos, at: performance.now() }
    shown.value = null
    if (isBack && isWithKeys) props.focusText()
}

function showTasks() {
    const list = theirs.value
    close()
    emit('tasks', list)
}
function goOn() {
    const { userId, pos } = shown.value
    close()
    props.showNext(userId, pos)
    if (isWithKeys) props.focusText()
}
function forget() {
    const { name: word, pos } = shown.value
    const takeBack = props.forgetMention(pos)
    close(true)
    if (!takeBack) return tellError(t('scribe', 'The name could not be changed.'))
    offerUndo(t('scribe', '“{name}” is only a word here now', { name: word }, undefined, plain), () => {
        if (!takeBack()) tellError(t('scribe', 'The text has been changed since. Use undo in the text instead.'))
    })
}
function onCardKey(event) {
    // Nothing of it gets to the shortcuts of the page, or to Talk
    event.stopPropagation()
    if (event.key === 'Escape') close(true)
}

const mentionOf = (target) => {
    const element = target.closest?.('.mention')
    return element && props.document.contains(element) ? props.getMention(element) : null
}
/** Text would open a popover of its own, with "@Pablo" and nothing else. So the click ends here, also above a section. */
function onClick(event) {
    const mention = mentionOf(event.target)
    if (!mention) return close()
    event.stopPropagation()
    const isSame = shown.value?.pos === mention.pos || (closed.pos === mention.pos && performance.now() - closed.at < SAME_CLICK_MS)
    close()
    if (mention.isHeading && props.hasForm) emit('heading', mention)
    else if (!isSame) open(mention, false)
}
/** The cursor stays where it is: on the name itself there is no place for it */
function onPress(event) {
    if (event.button === 0 && mentionOf(event.target)) event.preventDefault()
}
function onKey(event) {
    if (event.key !== 'Enter' || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return
    const mention = props.getMention()
    if (!mention) return
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat) return
    if (mention.isHeading && props.hasForm) emit('heading', mention)
    else open(mention, true)
}
/** … and in some versions already when the mouse is over a name */
const HOVER = ['mouseenter', 'pointerenter']
function onHover(event) {
    if (event.target.closest?.('.mention')) event.stopPropagation()
}
const listeners = [['mousedown', onPress], ['click', onClick], ['keydown', onKey], ...HOVER.map(event => [event, onHover])]
// Before the editor gets it
onMounted(() => {
    listeners.forEach(([event, work]) => props.document.addEventListener(event, work, true))
})
onBeforeUnmount(() => {
    listeners.forEach(([event, work]) => props.document.removeEventListener(event, work, true))
})

defineExpose({
    /** The text has to hold still */
    isInUse: () => shown.value !== null,
    close,
})
</script>

<style scoped>
.person-card__anchor {
    position: fixed;
    pointer-events: none;
}
.person-card__anchor > :deep(.v-popper) {
    display: block;
    width: 100%;
    height: 100%;
}
.person-card {
    box-sizing: border-box;
    width: 320px;
    max-width: calc(100vw - 32px);
    padding: 12px;
}
.person-card:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -4px;
    border-radius: var(--border-radius-large, 12px);
}
.person-card header {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 8px;
}
.person-card header > div {
    flex: 1 1 0;
    min-width: 0;
    overflow-wrap: anywhere;
}
.person-card__role {
    display: block;
    min-height: 1.5em;
    color: var(--color-text-maxcontrast);
}
.person-card__own {
    display: grid;
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--color-border);
}
.person-card__own:empty {
    display: none;
}
.person-card__own button {
    min-height: var(--default-clickable-area, 34px);
    margin: 0;
    padding: 4px 10px;
    border: 0;
    border-radius: var(--border-radius-element, 8px);
    background: none;
    color: var(--color-main-text);
    font-weight: normal;
    text-align: start;
}
.person-card__own button:is(:hover, :focus, :active) {
    background: var(--color-background-hover);
    color: var(--color-main-text);
}
.person-card__own button:focus-visible {
    outline: 2px solid var(--color-main-text);
}
</style>
