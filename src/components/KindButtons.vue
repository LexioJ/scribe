<template>
    <div class="kinds">
        <p :id="id">{{ label }}</p>
        <!-- In pairs, so that none stands alone in a second line -->
        <div class="kinds__buttons" role="group" :aria-labelledby="id">
            <div v-for="pair in [KINDS.slice(0, 2), KINDS.slice(2)]" :key="pair[0]">
                <NcButton v-for="kind in pair" :key="kind" :data-capture="kind" @click="$emit('choose', kind)">{{ kindName(kind) }}</NcButton>
            </div>
        </div>
    </div>
</template>

<script setup>
import { useId } from 'vue'
import { NcButton } from '@nextcloud/vue'
import { KINDS, kindName } from '../utils/noteKinds.js'

/** One button for each kind of entry, during the call and after it: people look for the same ones */
defineProps({ label: { type: String, required: true } })
defineEmits(['choose'])
const id = useId()
</script>

<style scoped>
.kinds {
    align-self: stretch;
}
.kinds p {
    margin: 0 0 8px;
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
</style>
