<template>
    <form class="person-form" @submit.prevent="submit()" @keydown.esc.stop="$emit('cancel')" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)">
        <label :for="inputId">{{ label }}</label>
        <slot />
        <input
            :id="inputId"
            ref="input"
            v-model="name"
            type="text"
            maxlength="100"
            autocomplete="off"
            :aria-describedby="`${inputId}-hint`"
            @input="searchSoon">
        <small :id="`${inputId}-hint`">{{ hint }}</small>
        <!-- Most people look for themselves, and were far below. If it is their name already, only the place stays. -->
        <button v-if="me && voice !== null" ref="meButton" type="button" class="person-form__me" :class="{ 'person-form__me--away': isMe }" :aria-label="`${meLabel}: ${voice}`" @click="choose(me)">
            <PersonAvatar :name="me.name" :user-id="me.userId" :size="24" />
            {{ meLabel }}
        </button>
        <!-- Always there and always as high: whoever is about to click must not see everything move when the contacts arrive -->
        <div ref="list" class="person-form__groups">
            <!-- In the list, where they are missing: nothing else has to move for it. Always there, otherwise a screen reader says nothing. -->
            <div v-if="there.length" class="person-form__there">
                <p role="status">{{ thereText }}</p>
                <button v-if="isNamesake" type="button" @click="$emit('submit', typed, null)">{{ t('scribe', 'Add somebody else with this name') }}</button>
            </div>
            <section v-for="group in groups" :key="group.label">
                <h4>{{ group.label }}</h4>
                <ul :aria-label="group.label">
                    <li v-for="person in group.people" :key="person.key">
                        <button type="button" @click="choose(person)">
                            <PersonAvatar :name="person.name" :user-id="person.userId" :url="person.avatar" :size="28" />
                            <span>
                                {{ person.name }}
                                <small v-if="person.detail">{{ person.detail }}</small>
                            </span>
                        </button>
                    </li>
                </ul>
            </section>
            <!-- An empty space looked as if the search was still going on -->
            <p v-if="onlyListed" class="person-form__nobody" role="status">{{ nobodyText }}</p>
        </div>
        <div v-if="!onlyListed" class="person-form__actions">
            <NcButton variant="tertiary" @click="$emit('cancel')">{{ t('scribe', 'Cancel') }}</NcButton>
            <NcButton type="submit" variant="primary" :disabled="!name.trim()">{{ t('scribe', 'Apply') }}</NcButton>
        </div>
        <slot name="below" />
    </form>
</template>

<script setup>
import { computed, onMounted, ref, useId } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import PersonAvatar from './PersonAvatar.vue'
import { usePeopleSearch } from '../composables/usePeopleSearch.js'
import { findContacts } from '../utils/contacts.js'
import { platformName } from '../utils/platform.js'

const props = defineProps({
    label: { type: String, required: true },
    initialName: { type: String, default: '' },
    /** People already in the transcript: [{ key, name, userId }] */
    people: { type: Array, default: () => [] },
    /** Keys of those who are not offered */
    without: { type: Array, default: () => [] },
    /** Everybody who is there already and must not come twice, only where somebody is added: [{ key, name, userId }]. They are not offered, but named. */
    there: { type: Array, default: () => [] },
    /** async (words) => everybody else who matches: [{ key, name, userId, avatar, email, detail }] */
    search: { type: Function, default: findContacts },
    foundLabel: { type: String, default: () => t('scribe', 'Contacts') },
    hint: { type: String, default: () => t('scribe', 'Any name, or someone from {platform}', { platform: platformName() }, undefined, { escape: false, sanitize: false }) },
    /** Somebody from the list, no other name, and not the user */
    onlyListed: { type: Boolean, default: false },
    /** Whose name this is about, for the button "That's me". null: without it, because the form is about something else */
    voice: { type: String, default: null },
    /** It is the name of the user already */
    isMe: { type: Boolean, default: false },
    /** What else can be done if nobody was found, as a sentence */
    nobodyHint: { type: String, default: '' },
})
/** submit: name, account ({ id, displayName } or null), entry of the list. there: somebody has typed the name of this one, who is there already. */
const emit = defineEmits(['submit', 'cancel', 'there'])

defineExpose({
    /** Somebody has typed something that is not applied yet */
    isTyped: () => name.value.trim() !== '' && name.value !== props.initialName,
    focus: () => input.value.focus(),
})

const MOST_NAMED = 3
const inputId = `person-${useId()}`
const input = ref(null)
const list = ref(null)
const name = ref(props.initialName)
const { query, me, matches, present, found, hasFailed, isAnswered, find, stop, searchFor } = usePeopleSearch({ people: () => props.people, search: words => props.search(words), without: () => [...props.without, ...props.there.map(({ key }) => key)] })
const typed = computed(() => name.value.trim().replace(/\s+/g, ' '))
const isTypedName = person => person.name.toLowerCase() === typed.value.toLowerCase()
/** Whoever misses somebody in the list sees where they are */
const thereText = computed(() => {
    if (!typed.value) return ''
    const meant = props.there.filter(isTypedName)
    const found = meant.length ? meant : props.there.filter(person => person.name.toLowerCase().includes(typed.value.toLowerCase()))
    const names = [...new Set(found.map(person => person.name))].slice(0, MOST_NAMED).join(', ')
    return names && t('scribe', 'There already: {names}', { names }, undefined, { escape: false, sanitize: false })
})
/** Two people may have the same name. In the text only the account tells them apart, so there is only one without. */
const isNamesake = computed(() => props.there.some(isTypedName) && !props.there.some(person => isTypedName(person) && person.userId === null))
const meButton = ref(null)
const meLabel = t('scribe', 'That\'s me')

const groups = computed(() => {
    const isMeOffered = me && !props.onlyListed && matches(me) && !props.people.some(({ key }) => key === me.key)
    return [
        { label: t('scribe', 'In this conversation'), people: present.value },
        { label: props.foundLabel, people: [...(isMeOffered ? [me] : []), ...found.value] },
    ].filter(({ people }) => people.length > 0)
})

const nobodyText = computed(() => {
    if (hasFailed.value) return t('scribe', 'The search did not work. Please try again.')
    if (!query.value || !isAnswered() || groups.value.length) return ''
    const text = t('scribe', 'Nobody found for “{name}”. Only people and groups in {platform} can be found here, sometimes only by their full name.', { name: query.value, platform: platformName() }, undefined, { escape: false, sanitize: false })
    return [text, props.nobodyHint].filter(Boolean).join(' ')
})

const searchSoon = () => searchFor(name.value)

function move(step) {
    const stops = [input.value, ...(meButton.value && !props.isMe ? [meButton.value] : []), ...(list.value?.querySelectorAll('button') ?? [])]
    stops[Math.max(0, stops.indexOf(document.activeElement) + step)]?.focus()
}

function choose(person) {
    emit('submit', person.name, person.userId === null ? null : { id: person.userId, displayName: person.name }, person)
}

async function submit() {
    if (props.onlyListed) {
        // Whoever is the only one so far may not be the only one of that name
        if (!isAnswered()) {
            stop()
            await find()
            if (!isAnswered()) return
        }
        const listed = groups.value.flatMap(({ people }) => people)
        return listed.length === 1 ? choose(listed[0]) : move(1)
    }
    const already = props.there.find(isTypedName)
    if (already) return emit('there', already)
    if (name.value.trim()) emit('submit', name.value.trim(), null)
}

onMounted(() => {
    input.value.focus()
    input.value.select()
    find()
})
</script>

<style scoped>
.person-form {
    display: grid;
    /* Long names must not widen the form */
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    padding: 8px;
}
.person-form label {
    font-weight: 600;
}
.person-form input {
    width: 100%;
    margin: 0;
}
.person-form__groups {
    /* In a small window there is only half of it above or below the field */
    height: var(--list-height, min(260px, 28vh));
    overflow-y: auto;
    /* A shadow at the edge where the list goes on: otherwise nobody looks for more people there */
    background:
        linear-gradient(var(--color-main-background) 30%, transparent) top / 100% 24px local,
        linear-gradient(transparent, var(--color-main-background) 70%) bottom / 100% 24px local,
        linear-gradient(var(--color-box-shadow), transparent) top / 100% 8px scroll,
        linear-gradient(transparent, var(--color-box-shadow)) bottom / 100% 8px scroll;
    background-repeat: no-repeat;
}
.person-form h4 {
    margin: 6px 0 2px;
    font-size: inherit;
    font-weight: 600;
    color: var(--color-text-maxcontrast);
}
.person-form__there p:not(:empty) {
    margin: 0;
    padding: 6px 0;
    overflow-wrap: anywhere;
}
.person-form__there button {
    min-height: 34px;
    margin: 0 0 6px;
    padding: 2px 12px;
}
.person-form__nobody {
    margin: 0;
    padding: 6px 0;
}
.person-form ul button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    margin: 0;
    padding: 4px 6px;
    border: 0;
    background: transparent;
    text-align: start;
    font-weight: normal;
}
.person-form ul button:hover,
.person-form ul button:focus-visible {
    background: var(--color-background-hover);
}
.person-form ul button:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
}
.person-form ul button > span:last-child {
    min-width: 0;
    overflow-wrap: anywhere;
}
.person-form small {
    color: var(--color-text-maxcontrast);
}
.person-form li small {
    display: block;
}
@media (max-height: 500px) {
    .person-form > small {
        display: none;
    }
}
.person-form__me {
    display: flex;
    align-items: center;
    justify-self: start;
    gap: 8px;
    min-height: 34px;
    margin: 0;
    padding: 2px 12px 2px 6px;
}
.person-form__me--away {
    visibility: hidden;
}
.person-form__actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 6px;
}
/* Beside the list of people there is too little room for both: "Abbre…", "Überneh…" */
.person-form__actions > * {
    flex: none;
}
</style>
