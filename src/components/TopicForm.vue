<template>
    <!-- In the place of the four buttons, and no higher than they are -->
    <form ref="root" class="topic" @submit.prevent="$emit('save')" @keydown.esc.stop.prevent="$emit('cancel')">
        <TopicField :id="id" v-model="form.title" v-model:is-proposed="form.isProposed" :choices="form.choices" enterkeyhint="done" />
        <div>
            <NcButton type="submit" variant="primary">{{ t('scribe', 'Save') }}</NcButton>
            <NcButton variant="tertiary" @click="$emit('cancel')">{{ t('scribe', 'Cancel') }}</NcButton>
        </div>
    </form>
</template>

<script setup>
import { nextTick, onMounted, ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import TopicField from './TopicField.vue'
import { focusOn } from '../utils/focus.js'

const props = defineProps({
    /** Of the field. Its name stands above it, see KindButtons. */
    id: { type: String, required: true },
    /** { title, choices, isProposed, at, takesFocus }. Its title is changed here: the same buttons stand in several places, and only one of them is in sight. */
    form: { type: Object, required: true },
})
defineEmits(['save', 'cancel'])
const root = ref(null)
onMounted(async () => {
    await nextTick()
    const isInSight = root.value?.checkVisibility?.({ visibilityProperty: true }) ?? true
    // Whoever comes back to it later may be somewhere else by then
    if (!isInSight || !props.form.takesFocus) return
    props.form.takesFocus = false
    focusOn(root.value.querySelector('input'))
})
</script>

<style scoped>
.topic {
    z-index: 1;
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: 4px;
}
.topic > :deep(input) {
    flex: 1 1 200px;
    min-width: 0;
    height: var(--default-clickable-area);
    margin: 0;
}
.topic > div:not([popover]) {
    display: flex;
    flex: 0 1 auto;
    gap: 4px;
}
</style>
