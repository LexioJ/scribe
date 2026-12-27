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
        <!-- Always there and always as high: whoever is about to click must not see everything move when the contacts arrive -->
        <div ref="list" class="person-form__groups">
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
        </div>
        <div v-if="!onlyListed" class="person-form__actions">
            <NcButton variant="tertiary" @click="$emit('cancel')">{{ t('scribe', 'Cancel') }}</NcButton>
            <NcButton type="submit" variant="primary" :disabled="!name.trim()">{{ t('scribe', 'Apply') }}</NcButton>
        </div>
    </form>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { getCurrentUser } from '@nextcloud/auth'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import PersonAvatar from './PersonAvatar.vue'
import { findContacts } from '../utils/contacts.js'
import { warn } from '../utils/logger.js'
import { platformName } from '../utils/platform.js'
import { personKey } from '../utils/transcriptDocument.js'

const props = defineProps({
    label: { type: String, required: true },
    initialName: { type: String, default: '' },
    /** What somebody has typed already to get here: that is a search */
    typed: { type: String, default: '' },
    /** People already in the transcript: [{ key, name, userId }] */
    people: { type: Array, default: () => [] },
    /** Keys of those who are not offered */
    without: { type: Array, default: () => [] },
    /** async (words) => everybody else who matches: [{ key, name, userId, avatar, email, detail }] */
    search: { type: Function, default: findContacts },
    foundLabel: { type: String, default: () => t('scribe', 'Contacts') },
    hint: { type: String, default: () => t('scribe', 'Any name, or someone from {platform}', { platform: platformName() }, undefined, { escape: false, sanitize: false }) },
    /** Somebody from the list, no other name, and not the user */
    onlyListed: { type: Boolean, default: false },
})
/** submit: name, account ({ id, displayName } or null), entry of the list */
const emit = defineEmits(['submit', 'cancel'])

const inputId = `person-${useId()}`
const input = ref(null)
const list = ref(null)
const name = ref(props.typed || props.initialName)
const query = ref(props.typed) // the initial name is no search
const contacts = shallowRef([])
const answered = ref(null) // which query the contacts belong to
const isAnswered = () => answered.value === query.value
let timer = null
let latest = 0

// Nextcloud leaves out the user who is searching
const user = getCurrentUser()
const me = user && { key: personKey({ userId: user.uid }), name: user.displayName || user.uid, userId: user.uid, detail: t('scribe', 'You') }

const groups = computed(() => {
    const matches = ({ key, name, email = '' }) => !props.without.includes(key) && [name, email].some(text => text.toLowerCase().includes(query.value.toLowerCase()))
    const present = props.people.filter(matches)
    // The server finds more than that, but until it has answered nobody wants to see those from before
    const found = isAnswered() ? contacts.value.filter(({ key }) => !props.without.includes(key)) : contacts.value.filter(matches)
    const others = [...(me && !props.onlyListed && matches(me) ? [me] : []), ...found]
        .filter(({ key }) => !props.people.some(person => person.key === key))
    return [
        { label: t('scribe', 'In this conversation'), people: present },
        { label: props.foundLabel, people: others },
    ].filter(({ people }) => people.length > 0)
})

async function find() {
    const request = ++latest
    const filter = query.value
    try {
        const found = await props.search(filter)
        if (request !== latest) return
        answered.value = filter
        contacts.value = found
    } catch (err) {
        warn('Contact search failed', err)
    }
}

function searchSoon() {
    query.value = name.value.trim()
    clearTimeout(timer)
    timer = setTimeout(find, 250)
}

/** More letters, before the field had the cursor */
watch(() => props.typed, (typed) => {
    if (!typed) return
    name.value = typed
    searchSoon()
})

function move(step) {
    const stops = [input.value, ...(list.value?.querySelectorAll('button') ?? [])]
    stops[Math.max(0, stops.indexOf(document.activeElement) + step)]?.focus()
}

function choose(person) {
    emit('submit', person.name, person.userId === null ? null : { id: person.userId, displayName: person.name }, person)
}

async function submit() {
    if (props.onlyListed) {
        // Whoever is the only one so far may not be the only one of that name
        if (!isAnswered()) {
            clearTimeout(timer)
            await find()
            if (!isAnswered()) return
        }
        const listed = groups.value.flatMap(({ people }) => people)
        return listed.length === 1 ? choose(listed[0]) : move(1)
    }
    if (name.value.trim()) emit('submit', name.value.trim(), null)
}

onMounted(() => {
    input.value.focus()
    if (!props.typed) input.value.select()
    find()
})
onBeforeUnmount(() => clearTimeout(timer))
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
