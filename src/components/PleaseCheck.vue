<template>
    <div v-if="reason" class="check" @click.capture="notePress">
        <p :id="textId"><strong>{{ t('scribe', 'Please check:') }}</strong> {{ reason }}</p>
        <!-- What can be done about it stands there as well. Without that, people asked why it stands there at all. -->
        <div class="check__answers">
            <slot />
            <NcButton size="small" :aria-describedby="textId" @click="$emit('leave')">{{ t('scribe', 'Leave as it is') }}</NcButton>
        </div>
    </div>
    <!-- With a role and a name: otherwise a screen reader says nothing when the focus comes -->
    <p v-else ref="done" class="check is-done" role="group" tabindex="-1" :aria-label="[t('scribe', 'Checked by you'), text].filter(Boolean).join(': ')">
        <CheckIcon :size="16" /> <span :id="textId">{{ t('scribe', 'Checked by you') }}</span>
    </p>
</template>

<script setup>
import { onUpdated, ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import CheckIcon from 'vue-material-design-icons/Check.vue'

/**
 * A hint below something the AI has written. It is no error message: an AI can misunderstand something, that is all. The slot
 * is for buttons that offer what can be done about it.
 */
const props = defineProps({
    /** As a sentence, '' if somebody has checked it */
    reason: { type: String, required: true },
    /** For aria-describedby of the field */
    textId: { type: String, required: true },
    /** What it is about, to be read out once it is checked */
    text: { type: String, default: '' },
})
defineEmits(['leave'])

const done = ref(null)
/**
 * The button that was pressed is gone afterwards, so the focus goes to what stands there now. Not into the text field: that opens
 * the keyboard of a phone. Noted on the way down to the button (capture): a browser updates the page before the click comes up again.
 */
let isPressed = false
function notePress({ target }) {
    isPressed = Boolean(target.closest('button'))
    // Whoever corrects the line by hand stays in it
    setTimeout(() => { isPressed = false })
}
onUpdated(() => { if (isPressed && !props.reason) done.value.focus() })
</script>

<style scoped>
/* Whoever skims the list has to find these, but not in red: nothing is broken */
.check {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 12px;
    align-items: center;
    justify-content: space-between;
    margin-block: 2px 4px;
    padding: 3px 4px 3px 8px;
    border-inline-start: 3px solid var(--color-element-warning, var(--color-warning));
    background: var(--color-background-dark);
    color: var(--color-main-text);
}
.check p {
    flex: 1 1 260px;
    margin: 0;
}
.check__answers {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
}
.check.is-done {
    justify-content: flex-start;
    gap: 4px;
    border-color: var(--color-element-success, var(--color-success));
    background: none;
}
.check.is-done:focus-visible {
    outline: 2px solid var(--color-main-text);
}
</style>
