<template>
	<NcDialog
		:name="t('scribe', 'Turn a recording into text')"
		:close-on-click-outside="false"
		@closing="close">
		<div class="import">
			<div v-if="isWorking" role="status">
				<NcProgressBar :value="progress" size="medium" />
				<p>{{ t('scribe', 'The recording is being transferred. Please keep this page open.') }}</p>
			</div>
			<template v-else>
				<!-- At the top, and from the first moment: below, it would be out of sight in a small window, while the button is not -->
				<NcNoteCard v-if="isException" :id="`${id}-exception`" type="info" class="import__exception">
					{{ t('scribe', 'This is an exception to your setting “{setting}”: the recording goes to the speech recognition chosen by your administration.', { setting: t('scribe', 'Only on this device') }, undefined, { escape: false, sanitize: false }) }}
				</NcNoteCard>
				<fieldset>
					<legend>{{ t('scribe', 'Which recording?') }}</legend>
					<p v-if="source" class="import__name">
						<SoundIcon :size="20" />
						{{ source.name }}
					</p>
					<div class="import__sources">
						<NcButton @click="pickFromFiles">
							<template #icon><FolderIcon :size="20" /></template>
							{{ t('scribe', 'Choose from Files') }}
						</NcButton>
						<NcButton @click="input.click()">
							<template #icon><UploadIcon :size="20" /></template>
							{{ t('scribe', 'Choose from this device') }}
						</NcButton>
						<input ref="input" type="file" accept="audio/*,video/*" class="hidden-visually" tabindex="-1" aria-hidden="true" @change="pickFromDevice">
					</div>
				</fieldset>
				<fieldset>
					<legend>{{ t('scribe', 'Who is speaking?') }}</legend>
					<NcCheckboxRadioSwitch v-model="kind" type="radio" name="scribe-import-kind" value="meeting" :description="t('scribe', 'Scribe tries to tell the voices apart. You name them afterwards.')">
						{{ t('scribe', 'Several people') }}
					</NcCheckboxRadioSwitch>
					<NcCheckboxRadioSwitch v-model="kind" type="radio" name="scribe-import-kind" value="dictation" :description="t('scribe', 'Text without names and times.')">
						{{ t('scribe', 'One person') }}
					</NcCheckboxRadioSwitch>
				</fieldset>
				<label class="import__language">
					{{ t('scribe', 'Language:') }}
					<select v-model="chosenLanguage">
						<option v-for="{ code, name } in languages" :key="code" :value="code">{{ name }}</option>
					</select>
				</label>
				<NcNoteCard v-if="problem" type="error">{{ problem }}</NcNoteCard>
				<p class="import__privacy">
					{{ t('scribe', 'Scribe sends a copy to the speech recognition chosen by your administration and then deletes its own. Your recording stays as it is.') }}
				</p>
			</template>
		</div>
		<template #actions>
			<NcButton v-if="isWorking" @click="close">{{ t('scribe', 'Cancel') }}</NcButton>
			<NcButton v-else variant="primary" :disabled="!source" :aria-describedby="isException ? `${id}-exception` : undefined" @click="start">{{ t('scribe', 'Turn into text') }}</NcButton>
		</template>
	</NcDialog>
</template>

<script setup>
import { onBeforeUnmount, ref, useId } from 'vue'
import { getFilePickerBuilder } from '@nextcloud/dialogs'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcCheckboxRadioSwitch, NcDialog, NcNoteCard, NcProgressBar } from '@nextcloud/vue'
import FolderIcon from 'vue-material-design-icons/FolderOutline.vue'
import SoundIcon from 'vue-material-design-icons/FileMusicOutline.vue'
import UploadIcon from 'vue-material-design-icons/Upload.vue'
import { LANGUAGE_CODES, languageName } from '../utils/languages.js'
import { error } from '../utils/logger.js'

const props = defineProps({
	language: { type: String, default: 'de' },
	/** (options) => Promise, see useImport() */
	importRecording: { type: Function, required: true },
})
const emit = defineEmits(['close', 'done'])

const id = useId()
/** Whoever wants speech recognized only on this device has to know that this recording goes to a server, see improvesLive() */
const isException = loadState('scribe', 'config', {}).transcriptionMode === 'offline'
const input = ref(null)
const source = ref(null)
const kind = ref('meeting')
const chosenLanguage = ref(LANGUAGE_CODES.includes(props.language.slice(0, 2)) ? props.language.slice(0, 2) : 'en')
const languages = LANGUAGE_CODES
	.map(code => ({ code, name: languageName(code) }))
	.sort((a, b) => a.name.localeCompare(b.name))
const isWorking = ref(false)
const progress = ref(0)
const problem = ref('')
let abort = null

function pickFromDevice(event) {
	source.value = event.target.files[0] ?? source.value
	problem.value = ''
	event.target.value = '' // the same file can be chosen again
}

async function pickFromFiles() {
	try {
		const [node] = await getFilePickerBuilder(t('scribe', 'Which recording?'))
			.setMultiSelect(false)
			.setMimeTypeFilter(['audio/*', 'video/*'])
			.addButton({ label: t('scribe', 'Choose'), variant: 'primary', callback: () => {} })
			.build()
			.pickNodes()
		if (!node) return
		source.value = { fileId: Number(node.id ?? node.fileid), name: node.basename, lastModified: node.mtime?.getTime() ?? Date.now() }
		problem.value = ''
	} catch {
		// Closed without a choice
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
</style>
