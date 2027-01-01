<template>
    <!-- Without shortcuts, the dialogs of @nextcloud/vue do not close with Esc either -->
    <NcDialog :name="t('scribe', 'Keyboard shortcuts')" size="small" @closing="$emit('close')" @keydown.esc="$emit('close')">
        <template v-if="isOff">
            <p>{{ offText }}</p>
            <p class="keys__more">
                <a :href="settingsUrl" target="_blank" rel="noopener">{{ t('scribe', 'Open the settings in a new tab') }}</a>
            </p>
        </template>
        <div v-else class="keys">
            <NcHotkeyList v-for="{ label, rows } in groups" :key="label" :label="label">
                <NcHotkey v-for="row in rows" :key="row.label" :label="row.label">
                    <template #hotkey><NcKbd v-for="key in row.keys" :key="key">{{ key }}</NcKbd></template>
                </NcHotkey>
            </NcHotkeyList>
            <!-- Without this, the keys seem to be broken after a click into the text -->
            <p class="keys__more">{{ works.sound ? t('scribe', 'The other keys rest while you are writing. If you have clicked into the text, press Esc first.') : t('scribe', 'The keys rest while you are writing. If you have clicked into the text, press Esc first.') }}</p>
            <p v-if="isInTalk" class="keys__more">{{ t('scribe', 'These letters work while this tab is open. The keys of Talk go on working, for example M for the microphone.') }}</p>
            <!-- After an entry was changed, the focus is on its button -->
            <p v-if="works.pause" class="keys__more">{{ t('scribe', 'If a button is selected, the space bar presses it instead.') }}</p>
        </div>
    </NcDialog>
</template>

<script setup>
import { computed } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { NcDialog, NcHotkey, NcHotkeyList, NcKbd } from '@nextcloud/vue'
import { KINDS, kindName } from '../utils/noteKinds.js'
import { BACK_S } from '../composables/usePlayback.js'
import { isMac, soundKeyNames } from '../utils/soundKeys.js'
import { platformName } from '../utils/platform.js'
import { useOwnDialog } from '../utils/ownDialogs.js'

useOwnDialog()

/** Only what works here and now: nobody shall try a key in vain */
const props = defineProps({
    /** The user has switched them off for all apps */
    isOff: { type: Boolean, default: false },
    /** Only the letters. Talk has keys of its own, and “?” could be one of them one day. */
    isInTalk: { type: Boolean, default: false },
    /** See kindLetters() */
    letters: { type: Object, required: true },
    /** { pause: 'pause' | 'resume' | null, people: how many can be chosen, add, remove, write, topic, lookBack, sound, who: people with an account stand in the text } */
    works: { type: Object, required: true },
})
defineEmits(['close'])

const groups = computed(() => {
    const { pause, people, add, remove, write, topic, lookBack, sound, who } = props.works
    const { play, back } = soundKeyNames()
    const row = (isThere, label, ...keys) => isThere ? [{ label, keys }] : []
    return [
        {
            label: t('scribe', 'Write something down'),
            rows: write ? [
                ...KINDS.filter(kind => props.letters[kind]).map(kind => ({ label: kindName(kind), keys: [props.letters[kind].toUpperCase()] })),
                ...row(topic && props.letters.topic, t('scribe', 'New topic'), props.letters.topic?.toUpperCase()),
                { label: t('scribe', 'Go on to the person and the date of a task'), keys: ['Tab'] },
                { label: t('scribe', 'Save the entry'), keys: ['Enter'] },
                { label: t('scribe', 'Close the form without saving'), keys: ['Esc'] },
            ] : [],
        },
        {
            label: t('scribe', 'Who is speaking?'),
            rows: [
                ...row(people > 1, t('scribe', 'Choose who is speaking'), `1 – ${Math.min(people, 9)}`),
                ...row(add, t('scribe', 'Add person'), '+'),
                ...row(remove, t('scribe', 'Remove the lowest person, as long as they have not said anything'), '−'),
            ],
        },
        {
            label: t('scribe', 'In the text'),
            rows: row(who, t('scribe', 'Who is that? With the cursor beside a name'), isMac() ? '⌥' : 'Alt', 'Enter'),
        },
        {
            label: t('scribe', 'Read along'),
            rows: [
                ...row(lookBack, t('scribe', 'One passage back'), '←'),
                ...row(lookBack, t('scribe', 'One passage on'), '→'),
            ],
        },
        {
            label: t('scribe', 'Recording'),
            rows: pause ? row(true, pause === 'pause' ? t('scribe', 'Pause') : t('scribe', 'Continue'), t('scribe', 'Space bar')) : [],
        },
        {
            label: t('scribe', 'Audio recording, also while you write'),
            rows: [
                ...row(sound, t('scribe', 'Play and stop'), ...play),
                ...row(sound, t('scribe', 'Back {seconds} seconds', { seconds: BACK_S }), ...back),
            ],
        },
        { label: t('scribe', 'Help'), rows: row(!props.isInTalk, t('scribe', 'Show the keyboard shortcuts'), '?') },
    ].filter(({ rows }) => rows.length)
})

const offText = t('scribe', 'You have switched keyboard shortcuts off in {platform}, so Scribe has none either. You can change that in your personal settings, below “Appearance and accessibility”. It counts as soon as this page is loaded again, so better not during a recording.', { platform: platformName() }, undefined, { escape: false, sanitize: false })
const settingsUrl = generateUrl('/settings/user/theming')
</script>

<style scoped>
.keys {
    /* Smaller than in the settings of other apps: it is opened during a meeting, and shall fit at a glance */
    --default-clickable-area: 28px;

    display: flex;
    flex-direction: column;
    gap: 12px;
}
.keys :deep(li > span) {
    padding-block: 4px;
}
.keys__more {
    margin: 0 0 8px;
    padding-inline: calc(var(--border-radius-element, 8px) + 4px);
    color: var(--color-text-maxcontrast);
}
.keys__more a {
    color: var(--color-main-text);
    text-decoration: underline;
}
</style>
