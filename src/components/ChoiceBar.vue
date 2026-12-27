<template>
    <fieldset class="choice-bar">
        <legend class="hidden-visually">{{ label }}</legend>
        <!-- In pairs, so that none stands alone in a second line -->
        <div v-for="pair in pairs" :key="pair[0].id">
            <label v-for="choice in pair" :key="choice.id" :title="choice.badge?.title">
                <input
                    v-model="chosen"
                    type="radio"
                    :name="id"
                    :value="choice.id"
                    :disabled="isReadonly && choice.id !== modelValue"
                    @click="choice.id === modelValue && $emit('again')">
                <span>
                    {{ choice.label }}
                    <template v-if="choice.badge">
                        <component :is="choice.badge.icon" class="choice-bar__icon" :size="14" :title="choice.badge.title" />{{ choice.badge.text }}
                    </template>
                </span>
            </label>
        </div>
    </fieldset>
</template>

<script setup>
import { computed, useId } from 'vue'

/** One of a few things, all of them in sight. The margin is up to whoever uses it. */
const props = defineProps({
    /** Only read out: what is chosen here */
    label: { type: String, required: true },
    modelValue: { type: String, required: true },
    /** [{ id, label, badge }]; badge: { icon, title, text } of something that waits there */
    choices: { type: Array, required: true },
    isReadonly: { type: Boolean, default: false },
})
/** again: a click on what is chosen already, maybe because of its badge */
const emit = defineEmits(['update:modelValue', 'again'])

const id = useId()
const chosen = computed({ get: () => props.modelValue, set: value => emit('update:modelValue', value) })
const pairs = computed(() => props.choices.flatMap((choice, i, all) => i % 2 ? [] : [all.slice(i, i + 2)]))
</script>

<style scoped>
.choice-bar {
    display: flex;
    flex-wrap: wrap;
    min-width: 0;
    padding: 3px;
    border: 0;
    border-radius: var(--border-radius-element, 8px);
    background: var(--color-background-dark);
}
.choice-bar > div {
    display: flex;
    flex: 1 1 auto;
}
.choice-bar label {
    flex: 1 1 0;
    min-width: max-content;
}
.choice-bar label > span {
    display: block;
    padding: 5px var(--choice-padding, 8px);
    border-radius: var(--border-radius-small, 4px);
    color: var(--color-text-maxcontrast);
    font-weight: 600;
    text-align: center;
    white-space: nowrap;
    cursor: pointer;
}
/* In the middle of the line, with the count right behind it */
.choice-bar__icon {
    display: inline-flex;
    margin-inline: 4px 2px;
    vertical-align: -2px;
}
.choice-bar input:checked + span {
    background: var(--color-main-background);
    color: var(--color-main-text);
    box-shadow: 0 0 2px var(--color-box-shadow);
}
/* Out of sight, but exactly there. With "hidden-visually" it is far above the page, and with the arrow keys the browser scrolls to it. */
.choice-bar label {
    position: relative;
}
.choice-bar input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    min-height: 0;
    margin: 0;
    opacity: 0;
    cursor: pointer;
}
.choice-bar input:focus-visible + span {
    outline: 2px solid var(--color-main-text);
}
</style>
