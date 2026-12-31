<template>
    <aside ref="root" class="people" :aria-label="t('scribe', 'Who is speaking?')">
        <h3>{{ t('scribe', 'Who is speaking?') }}</h3>
        <!-- Nobody knows yet whether the voices will be told apart, so nothing to press that would move a moment later -->
        <template v-if="isReady">
            <!-- Whoever has clicked once would otherwise believe that it has to go on like this -->
            <div v-if="chosen" class="people__help people__chosen">
                {{ t('scribe', 'Everything goes to {name} now.', { name: chosen.name }, undefined, { escape: false, sanitize: false }) }}
                <NcButton variant="secondary" @click="$emit('select', chosen.id)">{{ t('scribe', 'Recognize the voices again') }}</NcButton>
            </div>
            <p v-else-if="detectsSpeakers" class="people__help people__help--steady">
                {{ heardCount ? t('scribe', 'Scribe recognizes the voices. If a name in the text is wrong, click it there.') : t('scribe', 'Scribe recognizes the voices. You can already enter who is there: then one click is enough later.') }}
            </p>
            <!-- The message about it is gone after some seconds, and until somebody clicks, everything goes to one voice -->
            <p v-else-if="hasLostVoices" class="people__help people__help--steady">
                {{ people.length > 1
                    ? hasKeys ? t('scribe', 'Voices are not told apart now. Click whoever is speaking, or press 1 to 9.') : t('scribe', 'Voices are not told apart now. Click whoever is speaking.')
                    : t('scribe', 'Voices are not told apart now. Add everyone, and click whoever is speaking.') }}
            </p>
            <!-- No advice against clicking: a service may hear one voice only, and then nothing else tells who was speaking -->
            <p v-else-if="people.length > 1 && willDetect" class="people__help">
                {{ t('scribe', 'After the recording, Scribe tries to tell the voices apart, and then you can give them these names. It is more certain if you click whoever is speaking.') }}
            </p>
            <p v-else-if="people.length > 1" class="people__help">
                {{ hasKeys ? t('scribe', 'Click the person who is speaking, or press their number.') : t('scribe', 'Click the person who is speaking.') }}
            </p>
            <p v-else-if="willDetect" class="people__help">
                {{ t('scribe', 'You do not have to do anything: after the recording, Scribe tries to tell the voices apart. Or add everyone now and click who is speaking.') }}
            </p>
            <!-- Above the list: new voices appear at any time, and would push it away from under the mouse -->
            <PersonForm
                v-if="isAdding"
                ref="addForm"
                :label="t('scribe', 'Name of the person')"
                :there="there"
                @submit="add"
                @there="chooseInstead"
                @cancel="stopAdding" />
            <NcButton v-else data-add variant="tertiary" @click="startAdding()">
                <template #icon><PlusIcon :size="20" /></template>
                {{ t('scribe', 'Add person') }}
            </NcButton>
            <ul>
                <li v-for="(person, index) in people" :key="person.id">
                    <PersonForm
                        v-if="editingId === person.id"
                        ref="nameForms"
                        :label="t('scribe', 'Who is this?')"
                        :initial-name="person.isNew ? '' : person.name"
                        :people="othersThan(person)"
                        :voice="isMe(person) ? null : person.name"
                        @submit="(name, user) => rename(person.id, name, user)"
                        @cancel="cancel(person.id)">
                        <template v-if="heard.length">
                            <q v-for="sentence in heard" :key="sentence" class="people__quote people__quote--single">{{ sentence }}</q>
                            <!-- The voices are not always told apart well -->
                            <small v-if="heard.length > 1">{{ t('scribe', 'The name counts for all of this.') }}</small>
                        </template>
                        <!-- In here and not in the row: there it would be one more symbol for everybody, beside a name people click while somebody speaks -->
                        <template v-if="!isNameless(person)" #below>
                            <p v-if="stays" class="people__stays">{{ stays === 'only' ? t('scribe', 'At least one person has to stay.') : t('scribe', '{name} stays in this list, because there is text already, or it may still arrive. If somebody else was speaking, enter their name above.', { name: person.name }, undefined, { escape: false, sanitize: false }) }}</p>
                            <NcButton v-else variant="tertiary" data-remove @click="remove(person)">
                                <template #icon><RemoveIcon :size="18" /></template>
                                {{ t('scribe', 'Remove from the list') }}
                            </NcButton>
                        </template>
                    </PersonForm>
                    <div v-else class="person" :class="{ 'person--active': person.id === activeId, 'person--new': person.isNew, 'person--steady': namedMe.has(person.id) }" :style="namedMe.has(person.id) && { height: `${namedMe.get(person.id)}px` }">
                        <component
                            :is="asksFor(person) || canChoose ? 'button' : 'div'"
                            class="person__main"
                            :data-voice="person.id"
                            v-bind="asksFor(person) || canChoose ? { type: 'button', 'aria-pressed': String(person.id === selectedId) } : {}"
                            @click="asksFor(person) ? ask(person) : canChoose && $emit('select', person.id)">
                            <span
                                class="person__avatar"
                                :style="{ background: person.color, color: person.color === PRIMARY ? 'var(--color-primary-element-text)' : undefined, '--ring': person.id === activeId ? `${Math.round(level * 16)}px` : '0px' }"
                                aria-hidden="true">
                                <PersonAvatar v-if="person.assignedUser" :name="person.name" :user-id="person.assignedUser.id" :size="36" />
                                <template v-else>{{ asksFor(person) ? '?' : initials(person.name) }}</template>
                            </span>
                            <span class="person__text">
                                <span class="person__name">{{ asksFor(person) ? t('scribe', 'New voice') : person.name }}<span v-if="namesakes.has(person.id)" class="person__which"> ({{ person.assignedUser?.id ?? t('scribe', 'without an account') }})</span></span>
                                <!-- Otherwise people have to guess which voice it is -->
                                <q v-if="(person.isNew || namedMe.has(person.id)) && saidBy[person.id]" class="people__quote">{{ saidBy[person.id].join(' … ') }}</q>
                                <small :class="{ 'person__line--me': isNameless(person) || namedMe.has(person.id) }">{{ describe(person, index) }}</small>
                            </span>
                        </component>
                        <!-- In the last line of its voice, which keeps its height. A button inside of the other one is not possible. -->
                        <button v-if="offersMe && isNameless(person)" type="button" class="person__me" :aria-label="`${t('scribe', 'That\'s me')}: ${person.name}`" @click="nameMe(person, $event)">{{ t('scribe', 'That\'s me') }}</button>
                        <NcButton
                            v-if="!asksFor(person)"
                            variant="tertiary"
                            :aria-label="t('scribe', 'Change name of {name}', { name: person.name })"
                            @click="ask(person)">
                            <template #icon><PencilIcon :size="18" /></template>
                        </NcButton>
                    </div>
                </li>
            </ul>
        </template>
    </aside>
</template>

<script setup>
import { computed, inject, nextTick, ref, shallowRef, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import PencilIcon from 'vue-material-design-icons/Pencil.vue'
import RemoveIcon from 'vue-material-design-icons/AccountRemoveOutline.vue'
import PlusIcon from 'vue-material-design-icons/Plus.vue'
import PersonAvatar from './PersonAvatar.vue'
import PersonForm from './PersonForm.vue'
import { currentPerson } from '../utils/currentPerson.js'
import { announce } from '../utils/announce.js'
import { focusOn } from '../utils/focus.js'
import { isUnnamed } from '../utils/overview.js'
import { PRIMARY } from '../utils/personColors.js'
import { personKey } from '../utils/transcriptDocument.js'

const props = defineProps({
    people: { type: Array, required: true },
    selectedId: { type: String, default: null },
    speakingId: { type: String, default: null },
    level: { type: Number, default: 0 },
    /** Voices are told apart after the recording */
    willDetect: { type: Boolean, default: false },
    detectsSpeakers: { type: Boolean, default: false },
    /** The server told them apart, but another engine has taken over */
    hasLostVoices: { type: Boolean, default: false },
    /** False while speech recognition is getting ready */
    isReady: { type: Boolean, default: true },
    /** (id) => 'text' | 'only' | null, why somebody cannot be removed */
    whyStays: { type: Function, default: () => null },
    /** The first sentences of everybody, by the ID of the person */
    saidBy: { type: Object, default: () => ({}) },
})
/** me: with the ID of the voice the user says is theirs */
const emit = defineEmits(['select', 'rename', 'add', 'me', 'remove'])

/** See App. Without them, nothing here may speak of them. */
const hasKeys = inject('scribeHasKeys', true)
const editingId = ref(null)
const heard = shallowRef([]) // what a new voice had said when somebody began to look for its name
/** As it was when the form was opened: nothing changes its place under the mouse. If they have begun to speak meanwhile, a message says so. */
const stays = ref(null)
function ask({ id, isNew }) {
    stays.value = props.whyStays(id)
    heard.value = isNew ? [...new Set(props.saidBy[id])] : []
    editingId.value = id
}
const isAdding = ref(false)
const addForm = ref(null)
const nameForms = ref([])
let cameFrom = null // where the focus goes back to, for whoever has opened the form with a key
/** @param {HTMLElement|null} backTo null: to the button that opens it */
async function startAdding(backTo = null) {
    cameFrom = backTo
    isAdding.value = true
    await nextTick()
    addForm.value?.focus()
}
// Below many people, only its beginning would be in sight, without the names to choose from
const root = ref(null)
watch([editingId, isAdding], () => root.value.querySelector('.person-form')?.scrollIntoView?.({ block: 'nearest' }), { flush: 'post' })
const activeId = computed(() => props.selectedId ?? props.speakingId)
const heardCount = computed(() => props.people.filter(({ isExpected }) => !isExpected).length)
/**
 * Whether a click says who is speaking from now on. Not if the server knows: people clicked to correct one sentence, and
 * everything after it went there too. With one voice only, maybe it cannot tell them apart.
 */
const canChoose = computed(() => !props.detectsSpeakers || heardCount.value === 1)
/** A click on a voice without a name asks for it. If another engine has taken over from the server, it chooses them like everybody else, and the pencil asks. */
const asksFor = ({ isNew }) => isNew && props.detectsSpeakers
/** Somebody the user has chosen although the server tells the voices apart. That holds until it is taken back. */
const chosen = computed(() => props.detectsSpeakers && props.selectedId ? props.people.find(({ id }) => id === props.selectedId) : null)

/** Somebody entered beforehand is probably the next new voice */
function othersThan({ id }) {
    const others = props.people.filter(other => other.id !== id && !other.isNew).sort((a, b) => Boolean(b.isExpected) - Boolean(a.isExpected))
        .map(({ name, assignedUser }) => ({ name, userId: assignedUser?.id ?? null }))
    return [...new Map(others.map(person => [personKey(person), { ...person, key: personKey(person) }])).values()]
}

const keyOf = ({ name, assignedUser }) => personKey({ name, userId: assignedUser?.id ?? null })
/** Adding is for whoever is missing. Naming is not: a server often takes one person for two, and the same name joins them. */
const there = computed(() => [...new Map(props.people.filter(person => !isNameless(person))
    .map(person => [keyOf(person), { key: keyOf(person), id: person.id, name: person.name, userId: person.assignedUser?.id ?? null }])).values()])
/** IDs of different people with the same name: then it says which one is which */
const namesakes = computed(() => new Set(there.value.filter(({ key, name }) => there.value.some(other => other.key !== key && other.name === name))
    .flatMap(({ key }) => props.people.filter(person => keyOf(person) === key).map(({ id }) => id))))
/** Somebody has typed the name of a person who is there. They are chosen as if they had just been added: nobody has
 * said that they are speaking now, so they can still be removed. */
function chooseInstead({ id, name }) {
    if (canChoose.value && props.selectedId !== id) emit('select', id, { isClick: false })
    announce(t('scribe', 'There already: {names}', { names: name }, undefined, { escape: false, sanitize: false }))
    stopAdding()
}

function describe(person, index) {
    if (asksFor(person)) return t('scribe', 'Who is this?')
    if (person.id === chosen.value?.id) return t('scribe', 'chosen')
    if (person.id === activeId.value) return t('scribe', 'speaking') // short, because “That's me” stands beside it
    // Nobody has to choose somebody then
    if (props.detectsSpeakers) return person.isExpected && !person.hasText ? t('scribe', 'not heard yet') : ''
    return index < 9 && hasKeys ? t('scribe', 'Key {number}', { number: index + 1 }) : ''
}

function initials(name) {
    const words = name.trim().split(/\s+/)
    return (words[0][0] + (words.length > 1 ? words.at(-1)[0] : '')).toUpperCase()
}

const me = currentPerson()
const isMe = ({ assignedUser }) => me !== null && assignedUser?.id === me.userId
const isNameless = ({ isNew, name }) => isNew || isUnnamed(name)
/** Once they have their voice, the list stays calm. Whoever has only entered themselves beforehand has none yet. */
const offersMe = computed(() => me !== null && !props.people.some(person => isMe(person) && (!person.isExpected || person.hasText)))
/** ID → height: their rows stay as high as they were, otherwise the voices below would move away from under the mouse */
const namedMe = ref(new Map())
function nameMe({ id }, { target: button }) {
    namedMe.value = new Map([...namedMe.value, [id, button.parentElement.offsetHeight]])
    const next = nextNameless(id)
    emit('me', id)
    goTo(next?.id ?? id)
}

/** The voice without a name that comes after this one, also from the last one to the first */
function nextNameless(id) {
    const place = props.people.findIndex(person => person.id === id)
    return [...props.people.slice(place + 1), ...props.people.slice(0, place)].find(isNameless)
}
/**
 * The button or the form that had the focus is gone. Without this, the next Tab began at the top of the page, a dozen steps
 * away from the next voice.
 */
async function goTo(id) {
    await nextTick()
    await nextTick() // first, the page looks after a focus that is lost
    const row = [...root.value?.querySelectorAll('[data-voice]') ?? []].find(({ dataset }) => dataset.voice === id)
    focusOn(row?.matches('button') ? row : row?.parentElement.querySelector('button:not(.person__me)'))
}
/** Whoever takes a name back does it in the message, which goes then */
watch(() => props.people.filter(isNameless).map(({ id }) => id), (now, before) => {
    const back = now.find(id => namedMe.value.has(id) && !before.includes(id))
    if (back && document.activeElement?.closest('.toastify')) goTo(back)
})

function rename(id, name, user) {
    const next = nextNameless(id)
    emit('rename', id, name, user)
    editingId.value = null
    goTo(next?.id ?? id)
}
function cancel(id) {
    editingId.value = null
    goTo(id)
}

/** With the next one, or the last, or the button above them */
async function remove({ id }) {
    const place = props.people.findIndex(person => person.id === id)
    emit('remove', id)
    editingId.value = null
    await nextTick()
    const next = props.people[Math.min(place, props.people.length - 1)]
    next ? goTo(next.id) : focusOn(root.value?.querySelector('[data-add]'))
}

async function stopAdding() {
    isAdding.value = false
    await nextTick()
    await nextTick()
    focusOn(cameFrom ?? root.value?.querySelector('[data-add]'))
}
function add(name, user) {
    emit('add', name, user)
    stopAdding() // maybe there are more
}

defineExpose({
    startAdding,
    /** @returns {{focus: () => void}|undefined} the form in which somebody has typed a name that is not applied yet */
    findTyped: () => [addForm.value, ...nameForms.value].find(form => form?.isTyped()),
})
</script>

<style scoped>
.people {
    width: 260px;
    flex-shrink: 0;
    padding: 16px 12px;
    overflow-y: auto;
    border-inline-end: 1px solid var(--color-border);
}
.people h3 {
    margin: 0 0 8px 8px;
    font-size: 16px;
}
.people__help {
    margin: 0 8px 6px;
    color: var(--color-text-maxcontrast);
}
/* Another text must not move the button below */
.people__help--steady {
    min-height: 4lh;
}
/* The one that is meant is easier to find with its words, but two lines are enough for that */
.people__quote {
    display: -webkit-box;
    min-height: 2lh;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    font-weight: normal;
    overflow-wrap: anywhere;
    quotes: auto;
}
.people__quote--single {
    min-height: 0;
}
.people__quote::before {
    content: open-quote;
}
.people__quote::after {
    content: close-quote;
}
.people__chosen {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    color: var(--color-main-text);
}
.person {
    display: flex;
    align-items: center;
    margin-bottom: 4px;
    border: 2px solid transparent;
    border-radius: var(--border-radius-container, 12px);
}
/* Only where a click does something */
.person:has(button.person__main):hover {
    background: var(--color-background-hover);
}
.person {
    position: relative;
}
.person small.person__line--me {
    min-height: 30px;
    padding-block-start: 5px;
}
/* Above “That's me”, not half behind it. It stays there after the click. */
.person:has(.person__line--me) > .button-vue {
    align-self: flex-start;
}
.person--steady .person__name {
    white-space: nowrap;
}
.person__me {
    position: absolute;
    inset-inline-end: 6px;
    inset-block-end: 3px;
    min-height: 28px;
    margin: 0;
    padding: 2px 8px;
    font-size: 13px;
    white-space: nowrap;
}
.person--active {
    border-color: var(--color-primary-element);
    background: var(--color-primary-element-light);
}
.person--new {
    border: 2px dashed var(--color-warning-text);
}
.person__main {
    display: flex;
    /* With a name it is no button any more, and Nextcloud gives those other lines. Its height is kept, see nameMe(). */
    line-height: 1.25;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 12px;
    margin: 0;
    padding: 8px;
    border: 0;
    background: none;
    color: inherit;
    font-weight: normal;
    text-align: start;
}
/* The whole row shows it already. The color Nextcloud adds makes the small text hard to read. */
.person button.person__main:is(:hover, :focus, :active) {
    background: none;
    color: inherit;
}
.person button.person__main:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
    border-radius: var(--border-radius-container, 12px);
}
.person__avatar {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    flex-shrink: 0;
    border-radius: 50%;
    color: #fff;
    font-weight: 600;
    box-shadow: 0 0 0 var(--ring) color-mix(in srgb, var(--color-primary-element) 30%, transparent);
    transition: box-shadow .1s linear;
}
.person__text {
    min-width: 0;
}
.person__name {
    display: block;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
}
.people__stays {
    margin: 4px 0 0;
    color: var(--color-text-maxcontrast);
}
.person__which {
    font-weight: normal;
}
.person small {
    display: block;
    /* Nothing may move when somebody begins to speak */
    min-height: 1lh;
    color: var(--color-text-maxcontrast);
}
@media (prefers-reduced-motion: reduce) {
    .person__avatar { transition: none; box-shadow: none; }
}
@media (max-width: 720px) {
    .people {
        width: auto;
        overflow: visible;
        border-inline-end: 0;
        border-bottom: 1px solid var(--color-border);
    }
}
</style>
