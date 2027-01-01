<template>
	<NcDialog
		:name="isText ? t('scribe', 'Open a transcript') : t('scribe', 'Turn a recording into text')"
		size="normal"
		:close-on-click-outside="false"
		@closing="close">
		<!-- What is dropped beside the field must not take the place of the page -->
		<div class="import" :class="{ 'import--over': isOver }" @dragover.prevent="isOver = !isWorking" @dragleave.self="isOver = false" @drop.prevent="drop">
			<div v-if="isWorking" role="status">
				<NcProgressBar :value="progress" size="medium" />
				<p>{{ t('scribe', 'The recording is being transferred. Please keep this page open.') }}</p>
			</div>
			<template v-else>
				<!-- At the top, and from the first moment: below, it would be out of sight in a small window, while the button is not -->
				<NcNoteCard v-if="isException && !isText" :id="`${id}-exception`" type="info" class="import__exception">
					{{ t('scribe', 'This is an exception to your setting “{setting}”: the recording goes to the speech recognition chosen by your administration.', { setting: t('scribe', 'Only on this device') }, undefined, { escape: false, sanitize: false }) }}
				</NcNoteCard>
				<fieldset>
					<legend>{{ isText ? t('scribe', 'Which file?') : t('scribe', 'Which recording?') }}</legend>
					<p v-if="isText && !source" class="import__hint">{{ t('scribe', 'For example from Buzz, Teams or Zoom. Best is SRT or VTT: these keep the times, and the names if the program has written them. TXT has no times.') }}</p>
					<p v-if="source" class="import__name">
						<TextIcon v-if="isText" :size="20" />
						<SoundIcon v-else :size="20" />
						{{ source.name }}
					</p>
					<!-- Directly below the name, otherwise nobody sees it on an enlarged page. Always there: a screen reader only reads what changes in it -->
					<div role="status" class="import__status">
						<div v-if="found" class="import__found">
							<strong v-if="!found.guessed.length || !found.names.length">{{ foundPeople }}</strong>
							<span v-if="found.hasTimes">{{ t('scribe', 'Length: {time}', { time: shortTime(found.segments.at(-1).endTime) }) }}</span>
							<span v-else>{{ t('scribe', 'This file has no times, so it becomes a text without names. If your program can export SRT or VTT as well, choose that: these keep the times, and the names if the program has written them.') }}</span>
							<q>{{ beginning }}</q>
						</div>
					</div>
					<!-- A word in front of a colon may be something else, and only people can know that. The boxes stay, for whoever has hit the wrong one. -->
					<fieldset v-if="found?.guessed.length" class="import__names">
						<legend>{{ t('scribe', 'Are these all people? Untick what is no name.') }}</legend>
						<NcCheckboxRadioSwitch v-for="name in found.guessed" :key="name" :model-value="!noNames.includes(name)" @update:model-value="is => setName(name, is)">
							{{ name }}
						</NcCheckboxRadioSwitch>
					</fieldset>
					<div class="import__sources">
						<NcButton @click="input.click()">
							<template #icon><UploadIcon :size="20" /></template>
							{{ t('scribe', 'Choose from this device') }}
						</NcButton>
						<NcButton @click="pickFromFiles(false)">
							<template #icon><FolderIcon :size="20" /></template>
							{{ t('scribe', 'Choose from {platform}', { platform: platformName() }, undefined, { escape: false, sanitize: false }) }}
						</NcButton>
						<input ref="input" type="file" :accept="canImportSound ? `${TEXT_FILES},audio/*,video/*` : TEXT_FILES" class="hidden-visually" tabindex="-1" aria-hidden="true" @change="pickFromDevice($event, false)">
					</div>
				</fieldset>
				<fieldset v-if="!isText || (found?.hasTimes && !found.names.length)">
					<legend>{{ t('scribe', 'Who is speaking?') }}</legend>
					<NcCheckboxRadioSwitch v-model="kind" type="radio" name="scribe-import-kind" value="meeting" :description="isText ? t('scribe', 'Everything stands below one name at first. Click it to give single sections to others.') : t('scribe', 'Scribe tries to tell the voices apart. You name them afterwards.')">
						{{ t('scribe', 'Several people') }}
					</NcCheckboxRadioSwitch>
					<NcCheckboxRadioSwitch v-model="kind" type="radio" name="scribe-import-kind" value="dictation" :description="t('scribe', 'Text without names and times.')">
						{{ t('scribe', 'One person') }}
					</NcCheckboxRadioSwitch>
				</fieldset>
				<fieldset v-if="isText && (found?.hasTimes || sound)" ref="soundQuestion">
					<legend>{{ t('scribe', 'Do you have the recording as well?') }}</legend>
					<!-- Always there, so a screen reader says what was chosen -->
					<div role="status">
						<p v-if="sound" class="import__name">
							<SoundIcon :size="20" />
							{{ sound.name }}
							<NcButton variant="tertiary" :aria-label="t('scribe', 'Without this recording')" :title="t('scribe', 'Without this recording')" @click="sound = null">
								<template #icon><CloseIcon :size="20" /></template>
							</NcButton>
						</p>
						<p v-else class="import__hint">{{ t('scribe', 'It stays beside the transcript. You can leave this out.') }}</p>
					</div>
					<div class="import__sources">
						<NcButton @click="soundInput.click()">
							<template #icon><UploadIcon :size="20" /></template>
							{{ t('scribe', 'Recording from this device') }}
						</NcButton>
						<NcButton @click="pickFromFiles(true)">
							<template #icon><FolderIcon :size="20" /></template>
							{{ t('scribe', 'Recording from {platform}', { platform: platformName() }, undefined, { escape: false, sanitize: false }) }}
						</NcButton>
						<input ref="soundInput" type="file" accept="audio/*,video/*" class="hidden-visually" tabindex="-1" aria-hidden="true" @change="pickFromDevice($event, true)">
					</div>
				</fieldset>
				<label v-if="!isText" class="import__language">
					{{ t('scribe', 'Language:') }}
					<select v-model="chosenLanguage">
						<option v-for="{ code, name } in languages" :key="code" :value="code">{{ name }}</option>
					</select>
				</label>
				<NcNoteCard v-if="problem" type="error">{{ problem }}</NcNoteCard>
				<p class="import__privacy">
					{{ isText
						? t('scribe', 'Scribe reads the file in your browser and saves a transcript in Files. No speech recognition or AI gets it. Your file stays as it is.')
						: t('scribe', 'Scribe sends a copy to the speech recognition chosen by your administration and then deletes its own. Your recording stays as it is.') }}
				</p>
			</template>
		</div>
		<template #actions>
			<NcButton v-if="isWorking" @click="close">{{ t('scribe', 'Cancel') }}</NcButton>
			<NcButton v-else-if="isText" variant="primary" :disabled="!found || isSaving" @click="save">{{ t('scribe', 'Create transcript') }}</NcButton>
			<NcButton v-else variant="primary" :disabled="!source" :aria-describedby="isException ? `${id}-exception` : undefined" @click="start">{{ t('scribe', 'Turn into text') }}</NcButton>
		</template>
	</NcDialog>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId } from 'vue'
import { getFilePickerBuilder } from '@nextcloud/dialogs'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcCheckboxRadioSwitch, NcDialog, NcNoteCard, NcProgressBar } from '@nextcloud/vue'
import CloseIcon from 'vue-material-design-icons/Close.vue'
import FolderIcon from 'vue-material-design-icons/FolderOutline.vue'
import SoundIcon from 'vue-material-design-icons/FileMusicOutline.vue'
import TextIcon from 'vue-material-design-icons/FileDocumentOutline.vue'
import UploadIcon from 'vue-material-design-icons/Upload.vue'
import { LANGUAGE_CODES, languageName } from '../utils/languages.js'
import { error } from '../utils/logger.js'
import { MAX_BYTES, SubtitleError, isNumbered, isSoundFile, isTextFile, readSubtitles } from '../utils/subtitles.js'
import { platformName } from '../utils/platform.js'
import { shortTime } from '../utils/transcriptDocument.js'

const TEXT_FILES = '.srt,.vtt,.txt'
/** Whoever sees more of them knows that the file was read correctly */
const SHOWN_NAMES = 6
const SHOWN_CHARS = 160

const props = defineProps({
	language: { type: String, default: 'de' },
	/** (options) => Promise, see useImport() */
	importRecording: { type: Function, required: true },
	/** The same for what another program has written */
	importText: { type: Function, required: true },
	/** (path) => Promise<Uint8Array>, see useTranscriptFiles() */
	download: { type: Function, required: true },
	/** Only with a service that turns recordings into text */
	canImportSound: { type: Boolean, default: false },
	/** What the user has asked for on the start page. A file of the other kind changes it. */
	startsWithText: { type: Boolean, default: false },
	/** Dropped on the start page */
	dropped: { type: Array, default: () => [] },
})
const emit = defineEmits(['close', 'done'])

const id = useId()
/** Whoever wants speech recognized only on this device has to know that this recording goes to a server, see improvesLive() */
const isException = loadState('scribe', 'config', {}).transcriptionMode === 'offline'
const input = ref(null)
const soundInput = ref(null)
const soundQuestion = ref(null)
const isText = ref(props.startsWithText || !props.canImportSound)
const source = shallowRef(null)
/** The recording a transcript belongs to */
const sound = shallowRef(null)
/** What stands in the chosen file, see readSubtitles() */
const found = shallowRef(null)
/** Words of the file that look like names and are none */
const noNames = ref([])
let bytes = null
const kind = ref('meeting')
const chosenLanguage = ref(LANGUAGE_CODES.includes(props.language.slice(0, 2)) ? props.language.slice(0, 2) : 'en')
const languages = LANGUAGE_CODES
	.map(code => ({ code, name: languageName(code) }))
	.sort((a, b) => a.name.localeCompare(b.name))
const isWorking = ref(false)
const isSaving = ref(false)
const isOver = ref(false)
const progress = ref(0)
const problem = ref('')
let abort = null

const foundPeople = computed(() => {
	const { names, hasTimes } = found.value
	if (!hasTimes) return t('scribe', 'A text without times')
	if (!names.length) return t('scribe', 'The file does not say who is speaking')
	if (names.every(isNumbered)) return names.length === 1 ? t('scribe', 'One voice without a name. You name it afterwards.') : t('scribe', '{count} voices without a name. You name them afterwards.', { count: names.length })
	const shown = names.slice(0, SHOWN_NAMES).join(', ')
	const values = { names: shown, count: names.length - SHOWN_NAMES }
	return names.length > SHOWN_NAMES ? t('scribe', '{names} and {count} more', values, undefined, { escape: false, sanitize: false }) : shown
})
const beginning = computed(() => {
	const text = found.value.segments.slice(0, 40).map(segment => segment.text).join(' ')
	return text.length > SHOWN_CHARS ? `${text.slice(0, SHOWN_CHARS).replace(/\s+\S*$/, '')} …` : text
})

let choices = 0
/** @param {File|{fileId: number, name: string, type: string, lastModified: number, size: number, path: string}} file */
async function choose(file, isBeside = false) {
	problem.value = ''
	if (isSoundFile(file)) {
		// Beside a text, or before it
		if (isBeside || (isText.value && (found.value || !props.canImportSound))) {
			sound.value = file
			if (!source.value) problem.value = t('scribe', 'This is a recording. Now choose the text that belongs to it.')
			return
		}
		isText.value = false
		source.value = file
		found.value = null
		return
	}
	if (isBeside) {
		problem.value = t('scribe', 'This file is not a recording.')
		return
	}
	const own = ++choices
	isText.value = true
	source.value = file
	found.value = null
	noNames.value = []
	try {
		if (file.size > MAX_BYTES) throw new SubtitleError('large')
		const content = file.fileId ? await props.download(file.path) : new Uint8Array(await file.arrayBuffer())
		if (own !== choices) return
		bytes = content
		found.value = readSubtitles(bytes, { isPlainText: isTextFile(file) && !/\.(?:srt|vtt)$/i.test(file.name) })
		// On an enlarged page nobody saw this question, because the button below can be pressed already
		nextTick(() => soundQuestion.value?.scrollIntoView?.({ block: 'nearest' }))
	} catch (err) {
		if (own !== choices) return
		if (!(err instanceof SubtitleError)) error('Could not read a file', err)
		problem.value = {
			unknown: t('scribe', 'Scribe finds no subtitles in this file. Export the transcript as SRT or VTT in the other program.'),
			empty: /\.(?:srt|vtt)$/i.test(file.name)
				? t('scribe', 'There is no text in this file. With Buzz, this can come from “Word-level timings”: let it transcribe the recording once more without them.')
				: t('scribe', 'There is no text in this file.'),
			large: t('scribe', 'This file is too large for a transcript. It may have up to 5 MB.'),
		}[err.reason] ?? (err.response?.status === 403 ? t('scribe', 'This file was shared with you for viewing only.') : t('scribe', 'The file could not be read. Please try again.'))
	}
}

function setName(name, isName) {
	noNames.value = isName ? noNames.value.filter(other => other !== name) : [...noNames.value, name]
	found.value = readSubtitles(bytes, { noNames: noNames.value })
}

/** Text first: a recording dropped together with it belongs to it */
async function chooseAll(files) {
	for (const file of [...files].sort((a, b) => isSoundFile(a) - isSoundFile(b)).slice(0, 2)) await choose(file)
}

chooseAll(props.dropped)

function pickFromDevice(event, isBeside) {
	const file = event.target.files[0]
	event.target.value = '' // the same file can be chosen again
	return file && choose(file, isBeside)
}

function drop(event) {
	isOver.value = false
	if (!isWorking.value) chooseAll(event.dataTransfer?.files ?? [])
}

async function pickFromFiles(isBeside) {
	try {
		const asFile = node => ({ name: node.basename, type: node.mime ?? '' })
		const isWanted = node => node.type === 'folder' || ((isBeside || props.canImportSound) && isSoundFile(asFile(node))) || (!isBeside && isTextFile(asFile(node)) && !/\.md$/i.test(node.basename))
		const [node] = await getFilePickerBuilder(isText.value && !isBeside ? t('scribe', 'Which file?') : t('scribe', 'Which recording?'))
			.setMultiSelect(false)
			.setFilter(isWanted)
			.addButton({ label: t('scribe', 'Choose'), variant: 'primary', callback: () => {} })
			.build()
			.pickNodes()
		if (!node) return
		await choose({ ...asFile(node), fileId: Number(node.id ?? node.fileid), path: node.path, size: node.size, lastModified: node.mtime?.getTime() ?? Date.now() }, isBeside)
	} catch {
		// Closed without a choice
	}
}

async function save() {
	if (isSaving.value) return
	isSaving.value = true
	// Only a recording takes long enough for that
	isWorking.value = Boolean(sound.value && !sound.value.fileId)
	progress.value = 0
	problem.value = ''
	abort = new AbortController()
	try {
		emit('done', await props.importText({
			source: source.value,
			subtitles: found.value,
			hasHeadings: found.value.hasTimes && (found.value.names.length > 0 || kind.value === 'meeting'),
			sound: sound.value,
			onProgress: (percent) => { progress.value = percent },
			signal: abort.signal,
		}))
	} catch (err) {
		if (abort.signal.aborted) return
		error('Could not save a transcript from another program', err)
		problem.value = err.response?.status === 507 ? t('scribe', 'Your storage is full.') : t('scribe', 'The transcript could not be saved. Please try again.')
	} finally {
		isWorking.value = isSaving.value = false
	}
}

async function start() {
	isWorking.value = true
	progress.value = 0
	problem.value = ''
	abort = new AbortController()
	try {
		const file = await props.importRecording({
			source: source.value,
			hasHeadings: kind.value === 'meeting',
			language: chosenLanguage.value,
			onProgress: (percent) => { progress.value = percent },
			signal: abort.signal,
		})
		emit('done', file)
	} catch (err) {
		if (abort.signal.aborted) return
		error('Could not import a recording', err)
		problem.value = {
			400: t('scribe', 'This file is not a recording, or it is larger than 2 GB.'),
			403: t('scribe', 'This file was shared with you for viewing only.'),
			409: t('scribe', 'No speech recognition for recordings is set up. Please contact your administration.'),
			507: t('scribe', 'Your storage is full.'),
		}[err.response?.status] ?? t('scribe', 'The recording could not be transferred. Please try again.')
	} finally {
		isWorking.value = false
	}
}

function close() {
	abort?.abort()
	emit('close')
}

const warnBeforeLeaving = (event) => { if (isWorking.value) event.preventDefault() }
window.addEventListener('beforeunload', warnBeforeLeaving)
onBeforeUnmount(() => window.removeEventListener('beforeunload', warnBeforeLeaving))
</script>

<style scoped>
.import {
	display: grid;
	gap: 16px;
	padding: 0 4px 12px;
}
.import .import__exception {
	margin: 0;
}
.import fieldset {
	margin: 0;
	padding: 0;
	border: 0;
}
.import legend {
	margin-bottom: 6px;
	font-weight: 600;
}
.import__name {
	display: flex;
	align-items: center;
	gap: 8px;
	margin-bottom: 8px;
	overflow-wrap: anywhere;
}
.import__sources {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}
.import__language {
	display: flex;
	align-items: center;
	gap: 8px;
}
.import__privacy {
	color: var(--color-text-maxcontrast);
}
.import__hint {
	margin-bottom: 8px;
	color: var(--color-text-maxcontrast);
}
.import__status:empty {
	display: none;
}
.import__found {
	display: grid;
	gap: 4px;
	margin-bottom: 8px;
	padding: 12px;
	border-radius: var(--border-radius-element, 8px);
	background: var(--color-background-dark);
	overflow-wrap: anywhere;
}
.import__names {
	margin-bottom: 8px;
}
.import__names legend {
	font-weight: normal;
}
.import--over {
	border-radius: var(--border-radius-element, 8px);
	outline: 2px dashed var(--color-primary-element);
	outline-offset: 4px;
}
</style>
