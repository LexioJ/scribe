<template>
	<div ref="root" class="words">
		<form class="words__add" @submit.prevent="add">
			<NcTextField
				ref="wordField"
				v-model="word"
				:label="t('scribe', 'Name or abbreviation')"
				:maxlength="MAX_LENGTH" />
			<NcButton type="submit" :disabled="!word.trim()">
				{{ t('scribe', 'Add') }}
			</NcButton>
		</form>
		<p v-for="name in failed" :key="name" class="words__failed" role="status">
			{{ t('scribe', '“{word}” is not saved yet.', { word: name }, undefined, plain) }}
			<NcButton @click="tryAgain(name)">{{ t('scribe', 'Try again') }}</NcButton>
		</p>
		<p class="words__hint" role="status">{{ words.every(isUseful) ? '' : t('scribe', 'The name alone does not help yet. Make a recording first: if it is wrong there, enter how.') }}</p>
		<ul v-if="words.length" ref="list" class="words__list" :aria-label="t('scribe', 'Own words')">
			<li v-for="entry in words" :key="entry.word" class="words__entry" :data-word="entry.word">
				<div class="words__line">
					<div class="words__text">
						<strong>{{ entry.word }}</strong>{{ ' ' }}<span v-if="entry.heard.length" class="words__heard">
							{{ t('scribe', 'instead of {spellings}', { spellings: entry.heard.join(', ') }, undefined, plain) }}
						</span>
					</div>
					<NcButton class="words__change" variant="tertiary" :aria-label="t('scribe', 'Change {word}', { word: entry.word }, undefined, plain)" :title="t('scribe', 'Change')" @click="edit(entry, true)">
						<template #icon>
							<PencilIcon :size="20" />
						</template>
					</NcButton>
					<NcButton variant="tertiary" :aria-label="t('scribe', 'Remove {word}', { word: entry.word }, undefined, plain)" :title="t('scribe', 'Remove')" @click="remove(entry)">
						<template #icon>
							<CloseIcon :size="20" />
						</template>
					</NcButton>
				</div>

				<form v-if="edited?.word === entry.word" class="words__edit" @submit.prevent="saveEdited" @keydown.esc.stop="cancel">
					<NcTextField
						v-if="edited.changesWord"
						v-model="edited.right"
						:label="t('scribe', 'Right spelling')"
						:maxlength="MAX_LENGTH" />
					<!-- One field for each, so nothing is cut at a comma that belongs to it -->
					<NcTextField
						v-for="(_, i) in edited.heard"
						:key="i"
						v-model="edited.heard[i]"
						:label="t('scribe', 'Wrong spelling')"
						:maxlength="MAX_LENGTH" />
					<NcTextField
						v-if="edited.heard.length < MAX_HEARD"
						v-model="edited.added"
						:label="edited.heard.length ? t('scribe', 'Another wrong spelling') : t('scribe', 'How it stands in the text, wrongly')"
						:maxlength="MAX_LENGTH"
						:helper-text="t('scribe', 'From the next recording on, Scribe always turns this into “{word}”, already while you speak.', { word: edited.right }, undefined, plain)" />
					<div class="words__actions">
						<NcButton type="submit" :disabled="!isChanged">{{ t('scribe', 'Save') }}</NcButton>
						<NcButton variant="tertiary" @click="cancel">{{ t('scribe', 'Cancel') }}</NcButton>
					</div>
				</form>
				<div v-else-if="!entry.heard.length" class="words__more">
					<NcButton class="words__wrong" variant="tertiary" :aria-label="`${wrongLabel(entry)} (${entry.word})`" @click="edit(entry)">
						{{ wrongLabel(entry) }}
					</NcButton>
				</div>
			</li>
		</ul>
	</div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcTextField } from '@nextcloud/vue'
import CloseIcon from 'vue-material-design-icons/Close.vue'
import PencilIcon from 'vue-material-design-icons/PencilOutline.vue'
import { focusOn } from '../utils/focus.js'
import { offerUndo, tellError } from '../utils/tell.js'
import { hasOwnCapitals } from '../utils/words.js'

const props = defineProps({
	/** [{ word, heard: [] }] */
	words: { type: Array, required: true },
	/** Stores the new list; resolves to false if that failed */
	save: { type: Function, required: true },
	/** Whether a word helps without a wrong spelling: only a speech service gets the list, and only after the recording */
	isSent: { type: Boolean, default: false },
})

/** As in WordList.php, which leaves out without a word what goes beyond */
const MAX_WORDS = 200
const MAX_HEARD = 10
const MAX_LENGTH = 60
const plain = { escape: false, sanitize: false }

const root = ref(null)
const wordField = ref(null)
const list = ref(null)
const word = ref('')
/** The entry whose form is open: { word, right, heard, added, changesWord } */
const edited = ref(null)
/** Words that could not be saved. The field may have another one in it by then. */
const failed = ref([])

/** While recording, a word on its own changes nothing, except the capitals of "ConnectX" */
const isUseful = (entry) => props.isSent || entry.heard.length > 0 || hasOwnCapitals(entry.word)
const wrongLabel = (entry) => isUseful(entry) ? t('scribe', 'Still spelled wrong?') : t('scribe', 'Enter the wrong spelling')

/**
 * One after the other, each with the list as the one before has left it.
 *
 * @param {(words: Array) => Array|null} change null: nothing to do any more
 * @returns {Promise<boolean>} false if it could not be saved
 */
let latest = Promise.resolve()
let waiting = 0 // changes the server has not answered yet
function store(change) {
	waiting++
	const work = latest.then(async () => {
		const words = change(props.words)
		return words === null || await props.save(words) !== false
	})
	latest = work.catch(() => {}).finally(() => { waiting-- })
	return work
}

/** Whoever leaves the page would lose it without a word: what is not saved yet, or only typed */
function warnBeforeLeaving(event) {
	const place = failed.value.length ? '.words__failed button' : word.value.trim() ? '.words__add input' : isChanged.value ? '.words__edit input' : null
	if (!place && !waiting) return
	event.preventDefault()
	// Whoever stays has to see where. While the browser asks, the page stands still.
	if (place) setTimeout(() => {
		const element = root.value?.querySelector(place)
		element?.focus()
		element?.scrollIntoView?.({ block: 'nearest' })
	})
}
onMounted(() => window.addEventListener('beforeunload', warnBeforeLeaving))
onBeforeUnmount(() => window.removeEventListener('beforeunload', warnBeforeLeaving))

const rowOf = (name) => [...list.value?.children ?? []].find(({ dataset }) => dataset.word === name)
async function goTo(name, selector) {
	await nextTick()
	const place = rowOf(name)?.querySelector(selector)
	// Somebody is typing the next word already
	if (word.value && document.activeElement?.closest('.words__add')) return
	place ? focusOn(place) : wordField.value?.focus()
}

/** People enter several names in a row, faster than the server answers. So the field is empty at once, and never touched again. */
async function add() {
	const name = word.value.trim()
	if (!name) return
	const isKnown = props.words.some(other => other.word === name)
	if (!isKnown && props.words.length >= MAX_WORDS) {
		tellError(t('scribe', 'There is only room for {count} words. Remove one first.', { count: MAX_WORDS }))
		return
	}
	word.value = ''
	failed.value = failed.value.filter(other => other !== name)
	// Nobody is asked for the wrong spelling here: whoever has never recorded can only guess it
	if (isKnown) return goTo(name, '.words__change')
	wordField.value?.focus()
	const isSaved = await store(words => words.some(other => other.word === name) ? null : [...words, { word: name, heard: [] }])
	if (!isSaved && !failed.value.includes(name)) failed.value.push(name)
}

async function tryAgain(name) {
	const typed = word.value
	word.value = name
	const work = add()
	word.value = typed
	await work
}

function edit(entry, changesWord = false) {
	edited.value = { word: entry.word, right: entry.word, heard: [...entry.heard], added: '', changesWord }
	return goTo(entry.word, '.words__edit input')
}

/** What the open form would make of the entry */
const result = computed(() => {
	if (!edited.value) return null
	const right = edited.value.right.trim()
	const kept = edited.value.heard.map(spelling => spelling.trim())
	return { word: right, heard: [...new Set([...kept, edited.value.added.trim()])].filter(spelling => spelling && spelling !== right) }
})
const isChanged = computed(() => {
	const before = props.words.find(other => other.word === edited.value?.word)
	return Boolean(before && result.value.word && JSON.stringify([before.word, before.heard]) !== JSON.stringify([result.value.word, result.value.heard]))
})

async function saveEdited() {
	if (!isChanged.value) return
	const form = edited.value
	const before = form.word
	const entry = result.value
	// Whoever gives it the name of another entry gets the spellings of both
	const other = entry.word !== before && props.words.find(({ word }) => word === entry.word)
	if (other) entry.heard = [...new Set([...other.heard, ...entry.heard])]
	if (entry.heard.length > MAX_HEARD) {
		tellError(t('scribe', 'There is only room for {count} wrong spellings of a word.', { count: MAX_HEARD }))
		return
	}
	if (!await store(words => words.filter(one => one.word !== other?.word).map(one => one.word === before ? entry : one))) return
	if (edited.value !== form) return // another one is open by now
	edited.value = null
	await goTo(entry.word, '.words__change')
}

async function cancel() {
	const { word: name, changesWord } = edited.value
	edited.value = null
	await goTo(name, changesWord || props.words.find(entry => entry.word === name)?.heard.length ? '.words__change' : '.words__wrong')
}

async function remove(entry) {
	const index = props.words.indexOf(entry)
	const next = props.words[index + 1] ?? props.words[index - 1]
	if (!await store(words => words.filter(other => other.word !== entry.word))) return
	if (edited.value?.word === entry.word) edited.value = null
	await goTo(next?.word, '.words__change')
	offerUndo(t('scribe', '“{name}” is removed', { name: entry.word }, undefined, plain), async () => {
		if (await store(words => words.some(other => other.word === entry.word) ? null : words.toSpliced(index, 0, entry))) await goTo(entry.word, '.words__change')
	})
}
</script>

<style scoped>
.words {
	max-width: 640px;
}
.words__add {
	display: grid;
	grid-template-columns: 1fr auto;
	align-items: center;
	gap: 8px;
}
.words__add > :last-child {
	margin-top: 6px;
}
.words__failed {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	margin-top: 8px;
	overflow-wrap: anywhere;
}
.words__hint:not(:empty) {
	margin-top: 12px;
	color: var(--color-text-maxcontrast);
}
.words__list {
	margin-top: 12px;
}
.words__entry {
	padding: 4px 0;
	border-bottom: 1px solid var(--color-border);
}
.words__line {
	display: flex;
	align-items: center;
	gap: 4px;
}
.words__text {
	flex: 1;
	min-width: 0;
	overflow-wrap: anywhere;
}
.words__heard {
	/* Beside the space */
	margin-inline-start: 4px;
	color: var(--color-text-maxcontrast);
}
.words__more {
	color: var(--color-text-maxcontrast);
}
.words__wrong {
	margin-inline-start: -8px;
}
.words__wrong :deep(.button-vue__text) {
	color: var(--color-text-maxcontrast);
	font-weight: normal;
	text-decoration: underline;
}
.words__edit {
	display: grid;
	gap: 8px;
	max-width: 480px;
	padding: 4px 0 8px;
}
.words__actions {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}
</style>
