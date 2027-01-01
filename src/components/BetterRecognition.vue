<template>
	<p v-if="state === 'impossible'" class="better better--none">{{ t('scribe', 'Fewer mistakes while you record would need a computer with a strong graphics card, and a browser that may use it.') }}</p>
	<div v-else-if="isThere" ref="place" class="better" role="group" :aria-label="name" tabindex="-1">
		<h3>{{ name }}</h3>
		<p>{{ t('scribe', 'Speech is recognized more accurately in this browser, also for meetings in another tab. In return, the text comes a few seconds later. It runs on this device.') }}</p>
		<div role="status">
			<p v-if="state === 'on' && isLanguageKnown" class="better__on"><CheckIcon :size="20" />{{ t('scribe', 'Switched on in this browser') }}</p>
			<p v-else-if="stateText">{{ stateText }}</p>
			<p v-if="problem === 'load'">{{ t('scribe', 'Loading did not work. Just try again, whole files that have arrived are kept.') }}</p>
			<p v-if="problem === 'space'">{{ t('scribe', 'This browser has too little space for it. Make room on your computer, then try again.') }}</p>
		</div>
		<NcProgressBar v-if="state === 'loading'" :value="progress" size="medium" class="better__progress" />
		<div v-if="actions.length" class="better__actions">
			<NcButton v-for="{ label, run } in actions" :key="label" @click="run">{{ label }}</NcButton>
		</div>
		<details class="better__more">
			<summary>{{ t('scribe', 'More about this') }}</summary>
			<ul>
				<li>{{ t('scribe', 'If your computer gets too busy during a recording, the simpler recognition goes on by itself from the same place.') }}</li>
				<li>{{ t('scribe', 'When you read along, the fastest recognition stays, because every word has to be there at once.') }}</li>
				<li>{{ t('scribe', 'It applies only to this browser on this computer. Browsers may delete the files when you sign out or when space runs out.') }}</li>
				<li>{{ t('scribe', 'The model is Cohere Transcribe 2.0 Nano, under the Apache License 2.0.') }}</li>
			</ul>
		</details>
	</div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcProgressBar } from '@nextcloud/vue'
import CheckIcon from 'vue-material-design-icons/Check.vue'
import { knowsLanguage, readChoice, storeChoice } from '../utils/betterChoice.js'
import { isWorthTrying, mayWork, tryRecognizer } from '../utils/betterTrial.js'
import { BETTER_MODEL, WHISPER_MODEL } from '../utils/browserModels.js'
import { focusOn, isNowhere } from '../utils/focus.js'
import { error } from '../utils/logger.js'
import { canCacheModels, deleteModel, downloadModel, findModelOnServer, isModelCached } from '../utils/modelCache.js'
import { platformName } from '../utils/platform.js'

const props = defineProps({
	language: { type: String, required: true },
})
/** The next recording uses something else than before */
const emit = defineEmits(['change'])

const name = t('scribe', 'Fewer mistakes while you record')
/**
 * null: nobody knows yet, or there is nothing to choose. 'impossible' | 'untried' | 'calculating' | 'hopeless' | 'worth-it' |
 * 'loading' | 'trying' | 'too-slow' | 'failed' | 'loaded' | 'late' | 'on'. loaded: the files are there, but nobody has switched it
 * on, for example because the page was left during the trial
 */
const state = ref(null)
const isThere = computed(() => state.value !== null)
const progress = ref(0)
/** null | 'load' | 'space' */
const problem = ref(null)
const megabytes = ref(BETTER_MODEL.megabytes)
let isGone = false
onUnmounted(() => { isGone = true })

const isLanguageKnown = computed(() => knowsLanguage(props.language))
const stateText = computed(() => {
	if (!isLanguageKnown.value) return t('scribe', 'So far, this works for German and English only.')
	return {
		untried: t('scribe', 'It needs a strong computer. Whether yours is strong enough can be tried in a few seconds, without loading anything.'),
		calculating: t('scribe', 'Trying your computer …'),
		hopeless: t('scribe', 'This computer is too slow for it. Everything stays as it is.'),
		'worth-it': t('scribe', 'This can work here. {size} MB are loaded once from {platform}, then your computer is tried with a short sound.', { size: megabytes.value, platform: platformName() }, undefined, { escape: false, sanitize: false }),
		loading: t('scribe', 'Loading. Leave this page open until it is done.'),
		trying: t('scribe', 'Trying your computer with a short sound. You do not hear it.'),
		'too-slow': t('scribe', 'This computer is too slow for it at the moment. The loaded files are deleted, and everything stays as it is. If other programs were busy, you can try again.'),
		loaded: t('scribe', 'The files are in this browser, but it is not switched on.'),
		late: t('scribe', 'At the start of a recording, your computer was not ready in time. Since then, recordings use the simpler recognition.'),
		failed: t('scribe', 'That did not work. It may be only for the moment, so you can try again. Until then, everything stays as it is.'),
	}[state.value] ?? ''
})
const actions = computed(() => {
	const filesActions = [{ label: t('scribe', 'Try again'), run: load }, { label: t('scribe', 'Delete the files'), run: switchOff }]
	if (state.value === 'on') return [{ label: t('scribe', 'Switch off and delete the files'), run: switchOff }]
	if (!isLanguageKnown.value) return []
	return {
		untried: [{ label: t('scribe', 'Try this computer'), run: tryComputer }],
		'worth-it': [{ label: t('scribe', 'Load {size} MB', { size: megabytes.value }), run: load }],
		'too-slow': [{ label: t('scribe', 'Try again'), run: tryComputer }],
		failed: filesActions,
		loaded: filesActions,
		late: filesActions,
	}[state.value] ?? []
})

/** The button that was pressed goes, and takes the focus with it */
const place = ref(null)
async function goTo(next) {
	state.value = next
	await nextTick()
	if (place.value && isNowhere(place.value)) focusOn(place.value)
}

/** Whisper takes over if the computer gets too busy, so it has to be there as well */
async function countMegabytes() {
	const missing = await Promise.all([BETTER_MODEL, WHISPER_MODEL].map(async model => await isModelCached(model) ? 0 : model.megabytes))
	megabytes.value = missing[0] + missing[1]
}

async function look() {
	if (!canCacheModels()) return
	const choice = await readChoice()
	await countMegabytes()
	if (choice?.is === 'on' && megabytes.value === 0) {
		state.value = 'on'
	} else if (await isModelCached(BETTER_MODEL)) {
		state.value = choice?.is === 'late' ? 'late' : 'loaded'
	} else if (await findModelOnServer(BETTER_MODEL) === 'ready') {
		// Tried before, but the browser has tidied up
		state.value = !await mayWork() ? 'impossible' : ['on', 'late'].includes(choice?.is) ? 'worth-it' : choice?.is === 'too-slow' ? 'too-slow' : 'untried'
	}
}
onMounted(() => look().catch(err => error('Better recognition: Could not look', err)))

async function tryComputer() {
	problem.value = null
	await goTo('calculating')
	const isWorthIt = await isWorthTrying()
	await countMegabytes()
	if (!isGone) await goTo(isWorthIt ? 'worth-it' : 'hopeless')
}

/** @returns {Promise<boolean>} true if nobody knows */
async function hasRoom() {
	const { quota, usage = 0 } = await navigator.storage?.estimate?.().catch(() => null) ?? {}
	return !quota || quota - usage > megabytes.value * 1e6
}

async function load() {
	problem.value = null
	progress.value = 0
	await countMegabytes()
	if (!await hasRoom()) {
		problem.value = 'space'
		return goTo('worth-it')
	}
	await goTo('loading')
	try {
		const total = megabytes.value || 1
		let done = 0
		for (const model of [WHISPER_MODEL, BETTER_MODEL]) {
			if (await isModelCached(model)) continue
			await downloadModel((percent) => { progress.value = Math.round((done + model.megabytes * percent / 100) / total * 100) }, model)
			done += model.megabytes
		}
	} catch (err) {
		error('Better recognition: Could not load', err)
		problem.value = err?.name === 'QuotaExceededError' ? 'space' : 'load'
		await countMegabytes()
		return goTo('worth-it')
	}
	await goTo('trying')
	const result = await tryRecognizer()
	if (result !== 'failed') await storeChoice({ is: result === 'fast' ? 'on' : 'too-slow' })
	if (result === 'too-slow') await deleteModel(BETTER_MODEL)
	emit('change')
	if (!isGone) await goTo(result === 'fast' ? 'on' : result)
}

async function switchOff() {
	await storeChoice(null)
	await deleteModel(BETTER_MODEL)
	await countMegabytes()
	emit('change')
	state.value = null
	await look()
	if (state.value !== null) await goTo(state.value)
}

defineExpose({ look })
</script>

<style scoped>
.better {
	max-width: 640px;
	margin-top: 24px;
}
.better:focus-visible {
	outline: 2px solid var(--color-main-text);
	outline-offset: 4px;
	border-radius: var(--border-radius-small);
}
.better h3 {
	margin: 0 0 4px;
	font-size: 16px;
	font-weight: 600;
}
.better p {
	margin-bottom: 8px;
}
.better--none {
	color: var(--color-text-maxcontrast);
}
.better__actions {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}
.better__on {
	display: flex;
	align-items: center;
	gap: 8px;
	font-weight: 600;
}
.better__progress {
	max-width: 400px;
	margin-bottom: 8px;
}
.better__more summary {
	width: fit-content;
	padding: 6px 0;
	cursor: pointer;
	font-weight: 600;
}
.better__more ul {
	list-style: disc;
	padding-inline-start: 20px;
}
</style>
