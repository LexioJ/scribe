<template>
    <aside ref="root" class="people" :aria-label="t('scribe', 'Who is speaking?')">
        <h3>{{ t('scribe', 'Who is speaking?') }}</h3>
        <!-- Whoever has clicked once would otherwise believe that it has to go on like this -->
        <div v-if="chosen" class="people__help people__chosen">
            {{ t('scribe', 'Everything goes to {name} now.', { name: chosen.name }, undefined, { escape: false, sanitize: false }) }}
            <NcButton variant="secondary" @click="$emit('select', chosen.id)">{{ t('scribe', 'Recognize the voices again') }}</NcButton>
        </div>
        <p v-else-if="detectsSpeakers" class="people__help people__help--steady">
            {{ heardCount ? t('scribe', 'Scribe recognizes the voices. If a name in the text is wrong, click it there.') : t('scribe', 'Scribe recognizes the voices. You can already enter who is there: then one click is enough later.') }}
        </p>
        <p v-else-if="people.length > 1" class="people__help">
            {{ t('scribe', 'Click the person who is speaking, or press their number.') }}
        </p>
        <p v-else-if="willDetect" class="people__help">
            {{ t('scribe', 'You do not have to do anything: after the recording, Scribe tries to tell the voices apart. Or add everyone now and click who is speaking.') }}
        </p>
        <!-- Above the list: new voices appear at any time, and would push it away from under the mouse -->
        <PersonForm
            v-if="isAdding"
            :label="t('scribe', 'Name of the person')"
            @submit="add"
            @cancel="isAdding = false" />
        <NcButton v-else variant="tertiary" @click="isAdding = true">
            <template #icon><PlusIcon :size="20" /></template>
            {{ t('scribe', 'Add person') }}
        </NcButton>
        <ul>
            <li v-for="(person, index) in people" :key="person.id">
                <PersonForm
                    v-if="editingId === person.id"
                    :label="t('scribe', 'Who is this?')"
                    :initial-name="person.isNew ? '' : person.name"
                    :people="othersThan(person)"
                    @submit="(name, user) => rename(person.id, name, user)"
                    @cancel="editingId = null">
                    <template v-if="heard.length">
                        <q v-for="sentence in heard" :key="sentence" class="people__quote people__quote--single">{{ sentence }}</q>
                        <!-- The voices are not always told apart well -->
                        <small v-if="heard.length > 1">{{ t('scribe', 'The name counts for all of this.') }}</small>
                    </template>
                </PersonForm>
                <div v-else class="person" :class="{ 'person--active': person.id === activeId, 'person--new': person.isNew }">
                    <component
                        :is="person.isNew || canChoose ? 'button' : 'div'"
                        class="person__main"
                        v-bind="person.isNew || canChoose ? { type: 'button', 'aria-pressed': String(person.id === selectedId) } : {}"
                        @click="person.isNew ? ask(person) : canChoose && $emit('select', person.id)">
                        <span
                            class="person__avatar"
                            :style="{ background: person.color, color: person.color === PRIMARY ? 'var(--color-primary-element-text)' : undefined, '--ring': person.id === activeId ? `${Math.round(level * 16)}px` : '0px' }"
                            aria-hidden="true">
                            <PersonAvatar v-if="person.assignedUser" :name="person.name" :user-id="person.assignedUser.id" :size="36" />
                            <template v-else>{{ person.isNew ? '?' : initials(person.name) }}</template>
                        </span>
                        <span class="person__text">
                            <span class="person__name">{{ person.isNew ? t('scribe', 'New voice') : person.name }}</span>
                            <!-- Otherwise people have to guess which voice it is -->
                            <q v-if="person.isNew && saidBy[person.id]" class="people__quote">{{ saidBy[person.id].join(' … ') }}</q>
                            <small>{{ describe(person, index) }}</small>
                        </span>
                    </component>
                    <NcButton
                        v-if="!person.isNew"
                        variant="tertiary"
                        :aria-label="t('scribe', 'Change name of {name}', { name: person.name })"
                        @click="ask(person)">
                        <template #icon><PencilIcon :size="18" /></template>
                    </NcButton>
                </div>
            </li>
        </ul>
    </aside>
</template>

<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import PencilIcon from 'vue-material-design-icons/Pencil.vue'
import PlusIcon from 'vue-material-design-icons/Plus.vue'
import PersonAvatar from './PersonAvatar.vue'
import PersonForm from './PersonForm.vue'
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
    /** The first sentences of everybody, by the ID of the person */
    saidBy: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['select', 'rename', 'add'])

const editingId = ref(null)
const heard = shallowRef([]) // what a new voice had said when somebody began to look for its name
function ask({ id, isNew }) {
    heard.value = isNew ? [...new Set(props.saidBy[id])] : []
    editingId.value = id
}
const isAdding = ref(false)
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
/** Somebody the user has chosen although the server tells the voices apart. That holds until it is taken back. */
const chosen = computed(() => props.detectsSpeakers && props.selectedId ? props.people.find(({ id }) => id === props.selectedId) : null)

/** Somebody entered beforehand is probably the next new voice */
function othersThan({ id }) {
    const others = props.people.filter(other => other.id !== id && !other.isNew).sort((a, b) => Boolean(b.isExpected) - Boolean(a.isExpected))
        .map(({ name, assignedUser }) => ({ name, userId: assignedUser?.id ?? null }))
    return [...new Map(others.map(person => [personKey(person), { ...person, key: personKey(person) }])).values()]
}

function describe(person, index) {
    if (person.isNew) return t('scribe', 'Who is this?')
    if (person.id === chosen.value?.id) return t('scribe', 'chosen')
    if (person.id === activeId.value) return t('scribe', 'speaking now')
    // Nobody has to choose somebody then
    if (props.detectsSpeakers) return person.isExpected && !person.hasText ? t('scribe', 'not heard yet') : ''
    return index < 9 ? t('scribe', 'Key {number}', { number: index + 1 }) : ''
}

function initials(name) {
    const words = name.trim().split(/\s+/)
    return (words[0][0] + (words.length > 1 ? words.at(-1)[0] : '')).toUpperCase()
}

function rename(id, name, user) {
    emit('rename', id, name, user)
    editingId.value = null
}

function add(name, user) {
    emit('add', name, user)
    isAdding.value = false
}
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
.person--active {
    border-color: var(--color-primary-element);
    background: var(--color-primary-element-light);
}
.person--new {
    border: 2px dashed var(--color-warning-text);
}
.person__main {
    display: flex;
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
