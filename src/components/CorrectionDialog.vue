<template>
	<NcDialog
		:name="t('scribe', 'Correct a word')"
		size="normal"
		@closing="$emit('close')">
		<form id="scribe-correction" class="correction" @submit.prevent="submit(false)" @keydown.esc="$emit('close')">
			<NcTextField
				ref="wrongField"
				v-model="wrong"
				:label="t('scribe', 'In the text it says')"
				:maxlength="MAX_LENGTH"
				:helper-text="countText" />
			<NcTextField
				ref="rightField"
				v-model="right"
				:label="t('scribe', 'Right spelling')"
				:maxlength="MAX_LENGTH" />
			<!-- Its place is always there, so that nothing moves while somebody types. Below both fields: it comes with the word, and Tab led to it instead of the second field. -->
			<div v-if="playback?.hasTimes.value" class="correction__hear">
				<HearButton v-if="place" :from="place.from" :to="place.to" />
			</div>
			<p class="correction__done" role="status">{{ doneText }}</p>
			<NcCheckboxRadioSwitch
				v-if="isWord"
				v-model="remembers"
				:description="futureText">
				{{ t('scribe', 'Remember for the future') }}
			</NcCheckboxRadioSwitch>
		</form>
		<template #actions>
			<NcButton variant="tertiary" :disabled="!count || !right.trim()" @click="submit(true)">
				{{ t('scribe', 'Replace and go on') }}
			</NcButton>
			<NcButton type="submit" form="scribe-correction" variant="primary" :disabled="!count || !right.trim()">
				{{ t('scribe', 'Replace everywhere') }}
			</NcButton>
		</template>
	</NcDialog>
</template>

<script setup>
import { computed, inject, nextTick, onMounted, ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcCheckboxRadioSwitch, NcDialog, NcTextField } from '@nextcloud/vue'
import HearButton from './HearButton.vue'
import { replacedText } from '../utils/replacedText.js'

const props = defineProps({
	/** What was selected in the text */
	selected: { type: String, default: '' },
	/** (wrong, right) => how often it would be replaced */
	countWord: { type: Function, required: true },
	/** (word) => { from, to }: when it was said, or null if that is not certain, see findWordPlace() */
	findPlace: { type: Function, default: () => null },
})
const playback = inject('scribePlayback', null)
/** correct: goesOn if the dialog stays open for the next word */
const emit = defineEmits(['close', 'correct'])

/** Whole sentences go wrong as well */
const MAX_LENGTH = 500
/** … but only words and names come up again, see WordList.php */
const MAX_WORD_LENGTH = 60
const wrong = ref(props.selected.length <= MAX_LENGTH ? props.selected : '')
const right = ref(wrong.value)
/**
 * Only if somebody ticks it. Names and terms were ticked by themselves, and all six people of a test were about to make every later
 * "Kutsche" a "Rutsche". No rule tells them from ordinary words: in German all nouns have a capital, and most misheard names are words.
 */
const remembers = ref(false)
const isComplete = computed(() => Boolean(wrong.value.trim() && right.value.trim()))
/** What it means for this word: somebody feared that every "sehen" would be wrong from now on, and was right */
const futureText = computed(() => {
	const hint = t('scribe', 'You can change this in the settings under Own words.')
	if (!isComplete.value) return `${t('scribe', 'Scribe then writes it correctly in new recordings.')} ${hint}`
	return `${t('scribe', 'In new recordings, “{wrong}” then always becomes “{right}”, also where “{wrong}” is right.', { wrong: wrong.value.trim(), right: right.value.trim() }, undefined, { escape: false, sanitize: false })} ${hint}`
})
const place = computed(() => props.findPlace(wrong.value.trim()))
const isWord = computed(() => Math.max(wrong.value.trim().length, right.value.trim().length) <= MAX_WORD_LENGTH)
const doneText = ref('')
const wrongField = ref(null)
const rightField = ref(null)

const count = computed(() => wrong.value.trim() === right.value.trim() ? 0 : props.countWord(wrong.value.trim(), right.value.trim()))
const countText = computed(() => {
	if (!wrong.value.trim()) return t('scribe', 'Tip: if you select the word in the text before, it stands here already.')
	// Before anything was changed, count the word itself
	const found = props.countWord(wrong.value.trim(), '')
	return found ? t('scribe', 'Found in the text: {count}', { count: count.value || found }) : t('scribe', 'This word is not in the text.')
})

onMounted(async () => {
	await nextTick()
	const field = wrong.value ? rightField.value : wrongField.value
	field?.focus()
	field?.select?.()
})

function submit(goesOn) {
	if (!count.value || !right.value.trim()) return
	const correction = { wrong: wrong.value.trim(), right: right.value.trim(), count: count.value, remembers: isWord.value && remembers.value }
	emit('correct', { ...correction, goesOn })
	if (!goesOn) return
	doneText.value = replacedText(correction)
	wrong.value = right.value = ''
	remembers.value = false
	wrongField.value?.focus()
}
</script>

<style scoped>
.correction {
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding: 4px 4px 16px;
}
.correction__hear {
	min-height: var(--default-clickable-area, 34px);
}
.correction__done {
	min-height: 3em; /* two lines, so that the box below does not move */
	margin: 0;
	color: var(--color-text-maxcontrast);
}
/* On an enlarged page the box was out of sight, and nothing said so: both fields stand beside each other */
@media (max-height: 500px) and (min-width: 480px) {
	.correction {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 2px 12px;
		padding-block: 0 4px;
	}
	.correction > * {
		grid-column: 1 / -1;
	}
	.correction > :nth-child(1) {
		grid-column: 1;
	}
	.correction > :nth-child(2) {
		grid-column: 2;
	}
	.correction__hear {
		grid-column: 1;
	}
	/* In sight to its end: it says what the box does to this word */
	.correction :deep(.checkbox-content__description) {
		font-size: 13px;
		line-height: 1.3;
	}
	.correction__done {
		min-height: var(--default-clickable-area, 34px);
	}
	.correction__hear + .correction__done {
		grid-column: 2;
	}
}
</style>
