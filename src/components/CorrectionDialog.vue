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
			<p class="correction__done" role="status">{{ isRememberedByItself ? t('scribe', 'This looks like a name or a term, so Scribe remembers it for new recordings.') : doneText }}</p>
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
import { computed, nextTick, onMounted, ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcCheckboxRadioSwitch, NcDialog, NcTextField } from '@nextcloud/vue'
import { replacedText } from '../utils/replacedText.js'
import { isTerm } from '../utils/words.js'

const props = defineProps({
	/** What was selected in the text */
	selected: { type: String, default: '' },
	/** (wrong, right) => how often it would be replaced */
	countWord: { type: Function, required: true },
})
/** correct: goesOn if the dialog stays open for the next word */
const emit = defineEmits(['close', 'correct'])

const STORAGE_KEY = 'scribe_remember_words'
function remembersByDefault() {
	try {
		return localStorage.getItem(STORAGE_KEY) !== 'false'
	} catch {
		return true
	}
}

/** Whole sentences go wrong as well */
const MAX_LENGTH = 500
/** … but only words and names come up again, see WordList.php */
const MAX_WORD_LENGTH = 60
const wrong = ref(props.selected.length <= MAX_LENGTH ? props.selected : '')
const right = ref(wrong.value)
const choice = ref(null) // of the user, for this word
const remembers = computed({
	get: () => choice.value ?? (isComplete.value && remembersByDefault() && isTerm(wrong.value.trim(), right.value.trim())),
	set(is) {
		choice.value = is
		try {
			localStorage.setItem(STORAGE_KEY, String(is))
		} catch { /* private mode: simply not remembered */ }
	},
})
const isComplete = computed(() => Boolean(wrong.value.trim() && right.value.trim()))
/** The box changes by itself then, and somebody who does not see it must not miss that */
const isRememberedByItself = computed(() => choice.value === null && remembers.value)
/** What it means for this word: somebody feared that every "sehen" would be wrong from now on, and was right */
const futureText = computed(() => {
	const hint = t('scribe', 'You can change this in the settings under Own words.')
	if (!isComplete.value) return `${t('scribe', 'Scribe then writes it correctly in new recordings.')} ${hint}`
	return `${t('scribe', 'In new recordings, “{wrong}” then always becomes “{right}”.', { wrong: wrong.value.trim(), right: right.value.trim() }, undefined, { escape: false, sanitize: false })} ${hint}`
})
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
	choice.value = null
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
.correction__done {
	min-height: 3em; /* two lines, so that the box below does not move */
	margin: 0;
	color: var(--color-text-maxcontrast);
}
</style>
