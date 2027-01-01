<template>
    <!-- Below the entry, and as calm as the other hints: nothing is wrong, two people only have the same name -->
    <p v-if="height !== null" class="who who__done" role="status" :style="{ minHeight: `${height}px` }">{{ t('scribe', 'Noted') }}</p>
    <div v-else class="who" role="group" :aria-labelledby="`${id}-who`">
        <p :id="`${id}-who`" class="who__question">{{ t('scribe', 'Which {name} is meant?', { name }, undefined, plain) }}</p>
        <button v-for="{ userId } in choices" :key="userId" type="button" class="who__choice" @click="$emit('choose', userId)">
            <PersonAvatar :name="name" :user-id="userId" :size="24" />
            <span class="hidden-visually">{{ name }}, </span>
            <span>{{ details.get(userId) || userId }}</span>
        </button>
        <button type="button" class="who__leave" @click="$emit('choose', null)">{{ t('scribe', 'Only the name') }}</button>
    </div>
</template>

<script setup>
import { onMounted, shallowRef, useId } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import PersonAvatar from './PersonAvatar.vue'
import { loadProfile, roleOf } from '../utils/profile.js'

/** Two people who take part have the same name, and the task is for one of them */
const props = defineProps({
    name: { type: String, required: true },
    /** [{ userId }] */
    choices: { type: Array, required: true },
    /** Somebody has answered. As high as it was, so that nothing moves. */
    height: { type: Number, default: null },
})
/** With the account, null: the name is enough */
defineEmits(['choose'])

const plain = { escape: false, sanitize: false }
const id = useId()
/** What they do tells them apart better than the name of their account */
const details = shallowRef(new Map())
onMounted(async () => {
    const found = await Promise.all(props.choices.map(async ({ userId }) => [userId, roleOf(await loadProfile(userId))]))
    details.value = new Map(found)
})
</script>

<style scoped>
.who {
    display: flex;
    flex: 1 1 100%;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    margin: 4px 0;
}
.who__done {
    align-items: flex-start;
    color: var(--color-text-maxcontrast);
    font-size: .9em;
}
.who__question {
    flex: 1 1 100%;
    margin: 0;
    color: var(--color-text-maxcontrast);
    font-size: .9em;
}
.who button {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: var(--default-clickable-area, 34px);
    margin: 0;
    padding: 2px 10px;
    border: 1px solid var(--color-border-maxcontrast);
    border-radius: var(--border-radius-element, 8px);
    background: var(--color-main-background);
    color: var(--color-main-text);
    font-weight: normal;
    text-align: start;
}
.who button:is(:hover, :focus, :active) {
    background: var(--color-background-hover);
    color: var(--color-main-text);
}
.who button:focus-visible {
    outline: 2px solid var(--color-main-text);
}
.who .who__leave {
    border-color: transparent;
    color: var(--color-text-maxcontrast);
}
</style>
