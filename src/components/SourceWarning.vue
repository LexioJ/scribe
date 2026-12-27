<template>
    <p class="source-warning" role="status">
        <AlertIcon class="source-warning__icon" :size="18" />
        {{ text }}
    </p>
</template>

<script setup>
import AlertIcon from 'vue-material-design-icons/AlertOutline.vue'

/** During a call: something is wrong with the text */
defineProps({
    text: { type: String, required: true },
})
</script>

<style scoped>
.source-warning {
    display: flex;
    gap: 8px;
    margin: 0;
    color: var(--color-main-text);
}
.source-warning__icon {
    flex: none;
    align-self: flex-start;
    margin-top: 1px;
    color: var(--color-element-warning, var(--color-warning));
}
</style>
