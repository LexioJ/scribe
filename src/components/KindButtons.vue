<template>
    <div class="kinds">
        <div class="kinds__label">
            <p :id="id" :class="{ 'hidden-visually': $slots.label }">{{ label }}</p>
            <!-- Something more important, where there is no room for both -->
            <slot name="label" />
            <!-- Here, because the letters below are what makes people ask -->
            <button v-if="hasKeys" type="button" class="kinds__keys" data-keys :aria-label="t('scribe', 'Keyboard shortcuts')" :title="t('scribe', 'Keyboard shortcuts')" :aria-keyshortcuts="keys.isOff || keys.isInTalk ? undefined : '?'" @click="keys.show()">
                <KeyboardIcon :size="18" />
            </button>
        </div>
        <!-- In pairs, so that none stands alone in a second line -->
        <div class="kinds__buttons" role="group" :aria-labelledby="id">
            <div v-for="pair in [KINDS.slice(0, 2), KINDS.slice(2)]" :key="pair[0]">
                <NcButton v-for="kind in pair" :key="kind" :data-capture="kind" :disabled="isDisabled" :aria-keyshortcuts="letterOf(kind)" @click="$emit('choose', kind)">
                    {{ kindName(kind) }}<kbd v-if="letterOf(kind)" class="kinds__letter" aria-hidden="true">{{ letterOf(kind).toUpperCase() }}</kbd>
                </NcButton>
            </div>
        </div>
    </div>
</template>

<script setup>
import { computed, inject, useId } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import KeyboardIcon from 'vue-material-design-icons/KeyboardOutline.vue'
import { KINDS, kindName } from '../utils/noteKinds.js'

/** One button for each kind of entry, during the call and after it: people look for the same ones */
defineProps({
    label: { type: String, required: true },
    /** There is no document yet */
    isDisabled: { type: Boolean, default: false },
})
defineEmits(['choose'])
const id = useId()
/** { letters, isOff, show }, see App, and in Talk { isInTalk, isActive } as well: there they only work during a transcript. null on a phone. */
const keys = inject('scribeKeys', null)
const hasKeys = computed(() => keys !== null && keys.isActive !== false)
const letterOf = (kind) => hasKeys.value && !keys.isOff ? keys.letters[kind] ?? undefined : undefined
</script>

<style scoped>
.kinds {
    align-self: stretch;
}
.kinds__label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-block-end: 8px;
}
.kinds p {
    margin: 0;
    color: var(--color-text-maxcontrast);
    font-size: .95em;
}
.kinds__buttons,
.kinds__buttons > div {
    display: flex;
    flex: 1 1 auto;
    gap: 4px;
}
.kinds__buttons {
    flex-wrap: wrap;
}
.kinds__buttons :deep(.button-vue) {
    --button-padding-default: 8px;

    flex: 1 1 0;
    min-width: max-content;
}
/* No higher than the line beside it, so that the page has the same height with and without it */
.kinds__label .kinds__keys {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 24px;
    min-height: 0;
    margin: -2px 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-text-maxcontrast);
}
.kinds__label .kinds__keys:is(:hover, :focus, :active) {
    background: var(--color-background-hover);
    color: var(--color-main-text);
}
.kinds__label .kinds__keys:focus-visible {
    outline: 2px solid var(--color-main-text);
}
.kinds__letter {
    margin-inline-start: 6px;
    padding: 0 4px;
    border: 1px solid currentcolor;
    border-radius: 4px;
    background: none;
    box-shadow: none;
    color: inherit;
    font-family: inherit;
    font-size: 11px;
    font-weight: normal;
    line-height: 15px;
}
</style>
