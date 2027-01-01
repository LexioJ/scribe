<template>
    <!-- What takes its place is as high, so that nothing moves away from under the mouse -->
    <div ref="root" class="changed">
        <PleaseCheck :reason="reason" :text-id="id" @leave="$emit('leave', root.offsetHeight)">
            <NcButton v-if="change.now !== null" size="small" :disabled="!canEdit" :aria-describedby="id" @click="$emit('change', root.offsetHeight)">{{ t('scribe', 'Change …') }}</NcButton>
            <NcButton v-else-if="change.quote.text" size="small" :disabled="!canEdit" :aria-describedby="id" @click="$emit('remove', root.offsetHeight)">{{ t('scribe', 'Remove') }}</NcButton>
        </PleaseCheck>
        <!-- An AI has read it. So what was said stands there as well, and only people decide. Without a quote that proves it there is only the way to the place, and the form of the entry shows more of it. -->
        <p v-if="!change.quote.text" class="changed__quote">
            <button v-if="canShowPlace" type="button" @click="$emit('goto', change.quote.at)">{{ t('scribe', 'Go to {time}', { time: shortTime(change.quote.at) }) }}</button><template v-else>{{ shortTime(change.quote.at) }}</template>
        </p>
        <p v-else class="changed__quote">
            <template v-if="change.quote.name"><strong>{{ change.quote.name }}</strong>, </template><button v-if="canShowPlace" type="button" :title="t('scribe', 'Show what was said')" @click="$emit('goto', change.quote.at)">{{ shortTime(change.quote.at) }}</button><template v-else>{{ shortTime(change.quote.at) }}</template>: {{ t('scribe', '“{quote}”', { quote: change.quote.text }, undefined, plain) }}
        </p>
    </div>
</template>

<script setup>
import { computed, ref, useId } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import PleaseCheck from './PleaseCheck.vue'
import { lineOf } from '../utils/notes.js'
import { shortTime } from '../utils/transcriptDocument.js'

/** Something else was settled later than what stands in an entry, see changedLater.js. Nothing changes by itself. */
const props = defineProps({
    /** { note, now, person, quote }, see readChanged() */
    change: { type: Object, required: true },
    canEdit: { type: Boolean, default: true },
    /** The text stands beside it */
    canShowPlace: { type: Boolean, default: false },
})
/** change: open the form of the entry with what was settled later; remove: it was dropped; leave: the entry is right, all with the height of this hint; goto: show what was said, with the time */
defineEmits(['change', 'remove', 'leave', 'goto'])

const plain = { escape: false, sanitize: false }
const id = useId()
const root = ref(null)
const reason = computed(() => {
    const { note, now, person, quote } = props.change
    if (now === null) return quote.text ? t('scribe', 'Later in the conversation, this was probably dropped.') : t('scribe', 'Later in the conversation, this may have been dropped.')
    const values = { note: lineOf({ person: person ?? note.person, text: now }) }
    return t('scribe', 'Later in the conversation, they may have said: {note}', values, undefined, plain)
})
</script>

<style scoped>
.changed {
    flex-basis: 100%;
    margin-block: 4px 0;
}
.changed__quote {
    margin: 0;
    padding-inline-start: 11px;
    color: var(--color-text-maxcontrast);
    font-size: var(--font-size-small, 13px);
    overflow-wrap: anywhere;
}
.changed__quote button {
    display: inline;
    min-height: 0;
    margin: 0;
    padding: 0 2px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: inherit;
    font: inherit;
    text-decoration: underline;
}
.changed__quote button:hover,
.changed__quote button:focus-visible {
    color: var(--color-main-text);
}
.changed__quote button:focus-visible {
    outline: 2px solid var(--color-main-text);
}
</style>
