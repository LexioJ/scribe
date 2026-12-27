<template>
	<div class="words">
		<form class="words__form" @submit.prevent="add">
			<NcTextField
				ref="wordField"
				v-model="word"
				:label="t('scribe', 'Right spelling')"
				maxlength="60" />
			<NcTextField
				v-model="heard"
				:label="t('scribe', 'Scribe writes instead (optional)')"
				:helper-text="t('scribe', 'Separate several spellings with commas. Scribe replaces them wherever they appear as whole words.')" />
			<NcButton type="submit" :disabled="!word.trim()">
				{{ t('scribe', 'Add') }}
			</NcButton>
		</form>
		<ul v-if="words.length" class="words__list" :aria-label="t('scribe', 'Own words')">
			<li v-for="entry in words" :key="entry.word" class="words__entry">
				<div class="words__text">
					<strong>{{ entry.word }}</strong>
					<span v-if="entry.heard.length" class="words__heard">
						{{ t('scribe', 'instead of {spellings}', { spellings: entry.heard.join(', ') }, undefined, { escape: false, sanitize: false }) }}
					</span>
				</div>
				<NcButton variant="tertiary" :aria-label="t('scribe', 'Change {word}', { word: entry.word }, undefined, { escape: false, sanitize: false })" @click="edit(entry)">
					<template #icon>
						<PencilIcon :size="20" />
					</template>
				</NcButton>
				<NcButton variant="tertiary" :aria-label="t('scribe', 'Remove {word}', { word: entry.word }, undefined, { escape: false, sanitize: false })" @click="remove(entry)">
					<template #icon>
						<CloseIcon :size="20" />
					</template>
				</NcButton>
			</li>
		</ul>
	</div>
</template>

<script setup>
import { nextTick, ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcTextField } from '@nextcloud/vue'
import CloseIcon from 'vue-material-design-icons/Close.vue'
import PencilIcon from 'vue-material-design-icons/PencilOutline.vue'
import { splitHeard } from '../utils/words.js'

const props = defineProps({
	/** [{ word, heard: [] }] */
	words: { type: Array, required: true },
	/** Stores the new list; resolves to false if that failed */
	save: { type: Function, required: true },
})

const wordField = ref(null)
const word = ref('')
const heard = ref('')
let edited = null

async function add() {
	const entry = { word: word.value.trim(), heard: splitHeard(heard.value) }
	const known = props.words.find(other => other.word === entry.word)
	// Adding a word again adds spellings; only editing can remove them
	if (known && known.word !== edited) entry.heard = [...new Set([...known.heard, ...entry.heard])]
	const others = props.words.filter(other => other.word !== entry.word && other.word !== edited)
	if (await props.save([...others, entry]) === false) return
	edited = null
	word.value = ''
	heard.value = ''
	wordField.value?.focus()
}

async function edit(entry) {
	edited = entry.word
	word.value = entry.word
	heard.value = entry.heard.join(', ')
	await nextTick()
	wordField.value?.focus()
}

function remove(entry) {
	if (edited === entry.word) edited = null
	return props.save(props.words.filter(other => other.word !== entry.word))
}
</script>

<style scoped>
.words {
	max-width: 640px;
}
.words__form {
	display: grid;
	grid-template-columns: 1fr 1.4fr auto;
	align-items: start;
	gap: 8px;
}
.words__form > :last-child {
	margin-top: 6px;
}
.words__list {
	margin-top: 12px;
}
.words__entry {
	display: flex;
	align-items: center;
	gap: 4px;
	padding: 4px 0;
	border-bottom: 1px solid var(--color-border);
}
.words__text {
	flex: 1;
	min-width: 0;
	overflow-wrap: anywhere;
}
.words__heard {
	margin-inline-start: 8px;
	color: var(--color-text-maxcontrast);
}
@media (max-width: 600px) {
	.words__form {
		grid-template-columns: 1fr;
	}
}
</style>
