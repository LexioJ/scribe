<template>
	<div class="scribe-settings">
		<NcSettingsSection
			:name="t('scribe', 'Transcripts')"
			:description="t('scribe', 'Applies to new recordings. Changes are saved immediately.')">
			<div class="field">
				<NcSelect
					:model-value="selectedLanguage"
					:options="languages"
					:input-label="t('scribe', 'Spoken language')"
					:clearable="false"
					@update:model-value="option => save({ language: option.code })" />
				<p class="hint">
					{{ t('scribe', 'Suggested for every recording. You can still pick another language before you start.') }}
				</p>
			</div>

			<div class="field">
				<span id="scribe-folder-label" class="field__label">{{ t('scribe', 'Storage location') }}</span>
				<div class="folder">
					<FolderIcon :size="20" />
					<strong>{{ folderName }}</strong>
					<NcButton aria-describedby="scribe-folder-label" @click="chooseFolder">
						{{ t('scribe', 'Change folder') }}
					</NcButton>
				</div>
				<p class="hint">
					{{ t('scribe', 'Scribe lists the transcripts from this folder. If you change it, existing transcripts stay in the old folder and you find them in Files.') }}
				</p>
			</div>
		</NcSettingsSection>

		<NcSettingsSection
			:name="t('scribe', 'Own words')"
			:description="t('scribe', 'Names and technical terms that Scribe should spell correctly. Applies to new recordings.')">
			<WordList :words="settings.words" :save="words => save({ words })" />
			<p v-if="config.sharedWords?.length" class="hint">
				{{ t('scribe', 'Your administration has also added: {words}', { words: config.sharedWords.join(', ') }, undefined, { escape: false, sanitize: false }) }}
			</p>
		</NcSettingsSection>

		<NcSettingsSection
			:name="t('scribe', 'Where speech is recognized')"
			:description="t('scribe', 'Live text never comes from a cloud service. You decide whether sound may leave this device.')">
			<fieldset class="choices">
				<legend class="hidden-visually">{{ t('scribe', 'Where speech is recognized') }}</legend>
				<NcCheckboxRadioSwitch
					v-for="mode in modes"
					:key="mode.value"
					type="radio"
					name="scribe-mode"
					:value="mode.value"
					:model-value="settings.transcriptionMode"
					:disabled="mode.disabled"
					:description="mode.description"
					@update:model-value="value => save({ transcriptionMode: value })">
					{{ mode.name }}
				</NcCheckboxRadioSwitch>
			</fieldset>
			<NcNoteCard v-if="settings.transcriptionMode === 'server' && !config.hasServer" type="warning">
				{{ t('scribe', 'Your administration has not set up a server. Recordings cannot start until you choose another option.') }}
			</NcNoteCard>
		</NcSettingsSection>

		<NcSettingsSection
			v-if="settings.transcriptionMode !== 'server'"
			:name="t('scribe', 'Speech recognition in this browser')"
			:description="t('scribe', 'Usually you do not need to change anything here.')">
			<p v-if="currentEngine" class="current" role="status">
				<CheckIcon :size="20" />
				{{ currentEngine }}
			</p>

			<div class="field">
				<h3>{{ t('scribe', 'Built into the browser') }}</h3>
				<p>{{ speechStatusText }}</p>
				<NcButton
					v-if="speechStatus === 'downloadable' || speechStatus === 'downloading'"
					:disabled="installing || speechStatus === 'downloading'"
					@click="installLanguagePack">
					{{ installing || speechStatus === 'downloading' ? t('scribe', 'Loading language pack…') : t('scribe', 'Load language pack') }}
				</NcButton>
			</div>

			<div class="field">
				<h3>{{ t('scribe', 'Whisper') }}</h3>
				<p>
					{{ t('scribe', 'Used when the browser has no speech recognition of its own, and for sound from browser tabs and video calls. Text appears a few seconds later.') }}
				</p>
				<template v-if="canCacheModels()">
					<div v-if="progress !== null" class="progress" role="status">
						<NcProgressBar :value="progress" size="medium" />
						{{ t('scribe', 'Loading model: {percent}%', { percent: progress }) }}
					</div>
					<div v-else-if="isCached" class="model-status">
						{{ t('scribe', 'Loaded in this browser and ready to use.') }}
						<NcButton variant="tertiary" @click="removeModel">
							{{ t('scribe', 'Remove from browser') }}
						</NcButton>
					</div>
					<div v-else-if="isCached === false" class="model-status">
						{{ t('scribe', 'Loads automatically with the first recording that needs it.') }}
						<NcButton @click="loadModel">
							{{ t('scribe', 'Load now ({size} MB)', { size: WHISPER_MODEL.megabytes }) }}
						</NcButton>
					</div>
					<NcNoteCard v-if="modelMissing" type="error">
						{{ t('scribe', 'This model could not be loaded from {platform}. Please ask your administration to download it in the Scribe settings.', { platform: platformName() }, undefined, { escape: false, sanitize: false }) }}
					</NcNoteCard>
				</template>
			</div>
		</NcSettingsSection>
	</div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import axios from '@nextcloud/axios'
import { getFilePickerBuilder, showError, showSuccess } from '@nextcloud/dialogs'
import '@nextcloud/dialogs/style.css'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { NcButton, NcCheckboxRadioSwitch, NcNoteCard, NcProgressBar, NcSelect, NcSettingsSection } from '@nextcloud/vue'
import CheckIcon from 'vue-material-design-icons/Check.vue'
import FolderIcon from 'vue-material-design-icons/FolderOutline.vue'
import WordList from './WordList.vue'
import { Provider, expectedEngine } from '../utils/engineChoice.js'
import { LANGUAGE_CODES, languageName } from '../utils/languages.js'
import { error } from '../utils/logger.js'
import { canCacheModels, deleteModel, deleteOldModels, downloadModel, isModelCached } from '../utils/modelCache.js'
import { checkWebSpeechAvailability, installWebSpeechLanguage, mapToBcp47 } from '../utils/webSpeech.js'
import { WHISPER_MODEL } from '../utils/whisperModel.js'
import { platformName } from '../utils/platform.js'

const config = loadState('scribe', 'config', {})
const settings = reactive({
	language: (config.language || 'en').toLowerCase().split(/[-_]/)[0],
	defaultFolder: config.defaultFolder || 'Scribe',
	transcriptionMode: config.transcriptionMode || 'auto',
	words: config.words ?? [],
})

/** Save one change right away. Returns false and undoes it if the server refuses. */
async function save(change) {
	const previous = Object.fromEntries(Object.keys(change).map(key => [key, settings[key]]))
	Object.assign(settings, change)
	try {
		await axios.put(generateUrl('/apps/scribe/api/settings'), change)
		// The list of words shows the change itself
		if (!change.words) showSuccess(t('scribe', 'Saved'))
		return true
	} catch (err) {
		error('Could not save settings', err)
		Object.assign(settings, previous)
		showError(t('scribe', 'The change could not be saved.'))
		return false
	}
}

// Transcripts
const languages = LANGUAGE_CODES
	.map(code => ({ code, label: languageName(code) }))
	.sort((a, b) => a.label.localeCompare(b.label))
const selectedLanguage = computed(() => languages.find(({ code }) => code === settings.language))
const folderName = computed(() => settings.defaultFolder.replace(/^\/+/, ''))

async function chooseFolder() {
	let path
	try {
		path = await getFilePickerBuilder(t('scribe', 'Where should Scribe save transcripts?'))
			.setMimeTypeFilter(['httpd/unix-directory'])
			.allowDirectories(true)
			.setMultiSelect(false)
			.addButton({ label: t('scribe', 'Use this folder'), variant: 'primary', callback: () => {} })
			.build()
			.pick()
	} catch {
		return // Closed without choosing
	}
	if (path === '/') {
		showError(t('scribe', 'Please choose a folder, not the top level of your files.'))
	} else {
		await save({ defaultFolder: path })
	}
}

// Where speech is recognized
const modes = computed(() => [
	{
		value: 'auto',
		name: t('scribe', 'Automatic (recommended)'),
		description: config.hasServer
			? t('scribe', 'Scribe uses what your administration prefers and switches if that is not available: this device or your organization\'s server.')
			: t('scribe', 'Scribe uses the best speech recognition available on this device.'),
	},
	{
		value: 'offline',
		name: t('scribe', 'Only on this device'),
		description: t('scribe', 'Sound does not leave this device for speech recognition. You assign the speakers yourself, and there is no more accurate text after the recording.'),
	},
	{
		value: 'server',
		name: t('scribe', 'Only on your organization\'s server'),
		description: config.hasServer
			? t('scribe', 'Takes load off this device and can tell speakers apart automatically.')
			: t('scribe', 'Not available: your administration has not set up a server.'),
		disabled: !config.hasServer,
	},
])

// Browser speech recognition; asked every time because Chrome can turn it off remotely
const speechStatus = ref(null)
const installing = ref(false)
const speechStatusText = computed(() => {
	const language = languageName(settings.language)
	switch (speechStatus.value) {
	case null: return t('scribe', 'Checking…')
	case 'available': return t('scribe', 'Ready for {language}. Text appears while you speak.', { language })
	case 'downloadable':
	case 'downloading': return t('scribe', 'The language pack for {language} is still missing. Your browser loads it once, about 60 MB.', { language })
	default: return t('scribe', 'Not available for {language} in this browser. It currently works in Chrome on a computer.', { language })
	}
})

async function checkSpeech() {
	speechStatus.value = await checkWebSpeechAvailability(mapToBcp47(settings.language))
}

async function installLanguagePack() {
	installing.value = true
	const installed = await installWebSpeechLanguage(mapToBcp47(settings.language))
	if (!installed) showError(t('scribe', 'The language pack could not be loaded.'))
	await checkSpeech()
	installing.value = false
}

const currentEngine = computed(() => {
	if (speechStatus.value === null) return ''
	const available = [Provider.TRANSFORMERS]
	// A missing language pack is loaded when the recording starts
	if (speechStatus.value !== 'unavailable') available.push(Provider.WEBSPEECH)
	if (config.hasServer) available.push(Provider.WHISPERLIVEKIT)
	return {
		[Provider.WEBSPEECH]: t('scribe', 'Microphone recordings currently use the speech recognition built into this browser.'),
		[Provider.TRANSFORMERS]: t('scribe', 'Microphone recordings currently use Whisper in this browser.'),
		[Provider.WHISPERLIVEKIT]: t('scribe', 'Microphone recordings currently use your organization\'s server.'),
	}[expectedEngine(config.provider, settings.transcriptionMode, available)]
})

// Whisper model
const isCached = ref(null)
const progress = ref(null)
const modelMissing = ref(false)
async function loadModel() {
	modelMissing.value = false
	progress.value = 0
	try {
		await downloadModel(percent => { progress.value = percent })
		isCached.value = true
	} catch (err) {
		error('Could not load model', err)
		modelMissing.value = true
	} finally {
		progress.value = null
	}
}

async function removeModel() {
	await deleteModel()
	isCached.value = false
}

watch(() => settings.language, checkSpeech)
onMounted(async () => {
	checkSpeech()
	if (canCacheModels()) {
		await deleteOldModels()
		isCached.value = await isModelCached()
	}
})
</script>

<style scoped>
.field {
	max-width: 640px;
	margin-top: 20px;
}
.field:first-child {
	margin-top: 0;
}
.field h3 {
	margin: 0 0 4px;
	font-size: 16px;
	font-weight: 600;
}
.field__label {
	display: block;
	margin-bottom: 4px;
}
.hint {
	margin-top: 4px;
	color: var(--color-text-maxcontrast);
}
.folder,
.model-status {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
}
.choices {
	max-width: 640px;
	margin: 0;
	padding: 0;
	border: 0;
}
.current {
	display: flex;
	align-items: center;
	gap: 8px;
	font-weight: 600;
}
.progress {
	max-width: 400px;
}
.model-status,
.progress {
	margin-top: 8px;
}
</style>
