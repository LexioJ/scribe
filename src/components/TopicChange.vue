<template>
    <!-- In the place of the four buttons, as the form for a new topic -->
    <form ref="root" class="change" @submit.prevent="$emit('save')" @keydown.esc.stop.prevent="$emit('cancel')">
        <input :id="id" v-model="form.title" type="text" autocomplete="off" maxlength="200" enterkeyhint="done">
        <div>
            <NcButton type="submit" variant="primary">{{ t('scribe', 'Save') }}</NcButton>
            <NcButton variant="tertiary" @click="$emit('cancel')">{{ t('scribe', 'Cancel') }}</NcButton>
            <!-- Only the heading goes. At the end, so that nobody presses it instead of the others. -->
            <NcButton class="change__remove" variant="tertiary" @click="$emit('remove')">{{ t('scribe', 'Remove topic') }}</NcButton>
        </div>
    </form>
</template>

<script setup>
import { nextTick, onMounted, ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import { focusOn } from '../utils/focus.js'

/** What people are talking about gets another title, or is no topic. For a new one see TopicForm. */
const props = defineProps({
    /** Of the field. Its name stands above it, see KindButtons. */
    id: { type: String, required: true },
    /** { title, takesFocus }. Its title is changed here, see TopicForm. */
    form: { type: Object, required: true },
})
defineEmits(['save', 'cancel', 'remove'])
const root = ref(null)
onMounted(async () => {
    await nextTick()
    const isInSight = root.value?.checkVisibility?.({ visibilityProperty: true }) ?? true
    if (!isInSight || !props.form.takesFocus) return
    props.form.takesFocus = false
    const field = root.value.querySelector('input')
    focusOn(field)
    field.select()
})
</script>

<style scoped>
.change {
    z-index: 1;
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: 4px;
}
.change input {
    flex: 1 1 200px;
    min-width: 0;
    height: var(--default-clickable-area);
    margin: 0;
}
.change > div {
    display: flex;
    flex: 1 1 auto;
    gap: 4px;
}
.change__remove {
    margin-inline-start: auto;
}
</style>
