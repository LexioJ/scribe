<template>
    <ul v-if="others.length || waiting" class="others">
        <li v-if="waiting">
            <span class="others__dot" aria-hidden="true" />
            {{ waitingText(waiting) }}
        </li>
        <li v-for="entry in others.slice(0, 3)" :key="entry.id">
            <span class="others__dot" aria-hidden="true" />
            {{ writingText(entry) }}
        </li>
    </ul>
</template>

<script setup>
import { waitingText, writingText } from '../utils/noteKinds.js'

/** Who else is writing something down right now, so that nobody does the same */
defineProps({
    /** See createWhoWrites() */
    others: { type: Array, required: true },
    /** What waits for them, see waitingFor in useLiveNotes() */
    waiting: { type: Object, default: null },
})
</script>

<style scoped>
.others {
    margin: 0;
    padding: 0;
    color: var(--color-text-maxcontrast);
    font-size: .95em;
    list-style: none;
}
.others li {
    display: flex;
    gap: 8px;
    align-items: baseline;
}
.others__dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--color-primary-element);
    animation: others-pulse 1.6s ease-in-out infinite;
}
@keyframes others-pulse {
    50% {
        opacity: .3;
    }
}
@media (prefers-reduced-motion: reduce) {
    .others__dot {
        animation: none;
    }
}
</style>
