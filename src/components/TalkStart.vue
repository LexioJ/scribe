<template>
    <div ref="root" class="start" role="group" tabindex="-1" :aria-labelledby="`${id}-title`" :aria-describedby="`${id}-consent`">
        <h3 :id="`${id}-title`">{{ isShort ? t('scribe', 'Scribe is not writing along right now') : t('scribe', 'Transcribe this call') }}</h3>
        <NcNoteCard v-if="problem" type="error" role="alert">{{ problemText }}</NcNoteCard>
        <!-- Whoever comes back knows all this, and every second is missing in the transcript -->
        <template v-if="isShort">
            <NcButton variant="primary" :disabled="!sources.length" @click="$emit('start')">{{ startLabel }}</NcButton>
            <p>{{ t('scribe', 'Your transcript goes on in the same document, with the same settings as before. Whatever is said until you continue will be missing.') }}</p>
        </template>
        <p v-else>
            {{ t('scribe', 'The text appears here and is shared in this conversation.') }}
            {{ rightsText }}
            {{ t('scribe', 'No sound is recorded.') }}
            {{ t('scribe', 'To finish, just hang up.') }}
            {{ isOneToOne ? '' : t('scribe', 'It is enough if one person starts it.') }}
        </p>
        <p v-if="isEncrypted">{{ encryptionText }}</p>
        <template v-if="isShort">
            <p v-if="needsConsent" :id="`${id}-consent`">{{ consentText }}</p>
            <NcButton variant="tertiary" @click="showAll">{{ t('scribe', 'Change settings') }}</NcButton>
        </template>
        <template v-else-if="sources.length">
            <dl class="start__facts">
                <dt>{{ t('scribe', 'Speech recognition:') }}</dt>
                <dd>{{ sourceName(sources[0]) }}</dd>
                <dt><label for="scribe-talk-language">{{ t('scribe', 'Language:') }}</label></dt>
                <dd>
                    <select id="scribe-talk-language" :value="language" @change="$emit('update:language', $event.target.value)">
                        <option v-for="{ code, name } in languages" :key="code" :value="code">{{ name }}</option>
                    </select>
                </dd>
                <dt><label for="scribe-talk-audience">{{ t('scribe', 'Who works on it?') }}</label></dt>
                <dd>
                    <AudienceSelect
                        id="scribe-talk-audience"
                        :model-value="audience"
                        :is-one-to-one="isOneToOne"
                        aria-describedby="scribe-talk-audience-hint"
                        @update:model-value="$emit('update:audience', $event)" />
                </dd>
            </dl>
            <p id="scribe-talk-audience-hint" class="start__hint">{{ audienceText }} {{ helpersText }}</p>
            <p v-if="changesCaptions" class="start__hint">{{ t('scribe', 'This language then applies to the captions of everyone.') }}</p>
            <p v-if="runsInBrowser(sources[0])" class="start__hint">{{ t('scribe', 'Recognition runs on your computer, in addition to the call.') }}</p>
            <p v-if="needsConsent" :id="`${id}-consent`">{{ consentText }}</p>
            <NcButton variant="primary" @click="$emit('start')">{{ startLabel }}</NcButton>
        </template>
        <template v-else-if="isReady">
            <NcNoteCard type="info">
                <template v-if="isServerOnly">{{ t('scribe', 'There is no server for speech recognition in this call. In your settings you can allow recognition in the browser.') }}</template>
                <template v-else>{{ t('scribe', 'This browser cannot write down calls in this language yet.') }} {{ whisperHelp() }}</template>
            </NcNoteCard>
            <!-- Another one may work -->
            <p v-if="!isServerOnly">
                <label for="scribe-talk-language">{{ t('scribe', 'Language:') }}</label>
                {{ ' ' }}<select id="scribe-talk-language" :value="language" @change="$emit('update:language', $event.target.value)">
                    <option v-for="{ code, name } in languages" :key="code" :value="code">{{ name }}</option>
                </select>
            </p>
        </template>
    </div>
</template>

<script setup>
import { computed, nextTick, ref, useId } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcNoteCard } from '@nextcloud/vue'
import AudienceSelect from './AudienceSelect.vue'
import { EVERYBODY, NOBODY } from '../talk/announcement.js'
import { runsInBrowser, sourceName } from '../talk/callSourceNames.js'
import { TALK_CAPTIONS } from '../utils/engineChoice.js'
import { engineProblemText, whisperHelp } from '../utils/engineProblem.js'
import { LANGUAGE_CODES, languageName } from '../utils/languages.js'
import { platformName } from '../utils/platform.js'

const props = defineProps({
    /** Providers, best first; only known once `isReady` */
    sources: { type: Array, required: true },
    isReady: { type: Boolean, default: false },
    language: { type: String, required: true },
    /** Language of Talk's captions in this conversation, '' if Talk guesses */
    captionLanguage: { type: String, default: '' },
    /** Who works on the notes as well, see AudienceSelect */
    audience: { type: String, required: true },
    /** Everybody else who is in the call right now, null as long as nobody knows */
    people: { type: Array, default: null },
    isOneToOne: { type: Boolean, default: false },
    isPublic: { type: Boolean, default: false },
    isEncrypted: { type: Boolean, default: false },
    needsConsent: { type: Boolean, default: false },
    /** There is a transcript of this call that can go on */
    canContinue: { type: Boolean, default: false },
    /** … and somebody wants to change how */
    opensAll: { type: Boolean, default: false },
    problem: { type: String, default: null },
    /** The user allows no other speech recognition */
    isServerOnly: { type: Boolean, default: false },
})
defineEmits(['start', 'update:language', 'update:audience'])

const id = useId()
const root = ref(null)
defineExpose({
    /** Somebody comes from the button above the call. It does not run yet, so say what is still missing. */
    focus: () => root.value.focus({ preventScroll: true }),
})

// Going on takes one click. Everything else is there for whoever wants to change something.
const showsAll = ref(props.opensAll)
const isShort = computed(() => props.canContinue && !showsAll.value && (props.sources.length > 0 || !props.isReady))
async function showAll() {
    showsAll.value = true
    await nextTick()
    root.value.focus({ preventScroll: true }) // the pressed button is gone
}

// Talk knows more languages than Scribe's own engines
const languages = computed(() => [...new Set([...LANGUAGE_CODES, props.captionLanguage || props.language])]
    .map(code => ({ code, name: languageName(code.replace('_', '-')) }))
    .sort((a, b) => a.name.localeCompare(b.name)))

const changesCaptions = computed(() => props.sources[0] === TALK_CAPTIONS && props.captionLanguage !== props.language)

const rightsText = computed(() => {
    if (!props.isPublic) return t('scribe', 'Everyone can read and edit it.')
    return props.audience === NOBODY
        ? t('scribe', 'Guests can read along too, only you can edit it.')
        : t('scribe', 'Guests can read along too. Only you and those who work on it can edit it.')
})
const audienceText = computed(() => {
    if (props.audience === NOBODY) return t('scribe', 'Nobody else sees the suggestions of the AI.')
    const what = t('scribe', 'They also see the suggestions of the AI, and can change everything and post it in the chat.')
    return props.audience === EVERYBODY && !props.isOneToOne ? `${what} ${t('scribe', 'This applies to all except guests without an account.')}` : what
})

/** "Moderators" alone does not tell whether a colleague is one of them */
const helpersText = computed(() => {
    if (props.audience === NOBODY || !props.people) return ''
    const names = props.people.filter(({ user, isModerator }) => user && (isModerator || props.audience === EVERYBODY)).map(({ name }) => name)
    return names.length
        ? t('scribe', 'In the call right now: {names}.', { names: names.join(', ') }, undefined, { escape: false, sanitize: false })
        : t('scribe', 'None of them is in the call right now.')
})

const consentText = t('scribe', 'Ask them briefly: “Scribe is writing along here. Does everyone agree?”')
const encryptionText = t(
    'scribe',
    'This call is end-to-end encrypted, the transcript is not: it is stored in {platform} as readable text.',
    { platform: platformName() }, undefined, { escape: false, sanitize: false },
)

const startLabel = computed(() => {
    if (props.canContinue) return t('scribe', 'Continue transcript')
    return props.needsConsent ? t('scribe', 'Everyone agrees, start transcript') : t('scribe', 'Start transcript')
})

const problemText = computed(() => ({
    talk: t('scribe', 'Talk does not answer. Please try again.'),
    role: t('scribe', 'Only moderators of this conversation can start a transcript.'),
    engine: t('scribe', 'Speech recognition does not answer. Please try again.'),
    share: t('scribe', 'The transcript could not be shared. Nothing was written down.'),
    document: `${t('scribe', 'The document could not be opened. Nothing was written down.')} ${t('scribe', 'Please check whether your storage is full and the Text app is enabled.')}`,
}[props.problem] ?? engineText.value))
/** "The language pack could not be loaded", and who can do something about it */
const engineText = computed(() => {
    const { name, description } = engineProblemText(props.problem) ?? {}
    return name && `${name}. ${description}`
})
</script>

<style scoped>
.start {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    flex: none; /* the whole tab scrolls, with the list below */
    gap: 14px;
    padding: 12px 8px;
}
.start h3 {
    margin: 0;
    font-size: 1.2em;
}
.start p {
    margin: 0;
}
.start__facts {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 4px 12px;
    margin: 0;
}
.start__facts dt,
.start__facts dd {
    margin: 0;
    padding: 0;
    width: auto;
    font-weight: inherit;
    text-align: start;
}
.start__facts select {
    margin: 0;
}
.start__hint {
    color: var(--color-text-maxcontrast);
}
</style>
