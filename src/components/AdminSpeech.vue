<template>
	<NcSettingsSection
		:name="t('scribe', 'More accurate text after the recording')"
		:description="t('scribe', 'Optional. After a recording, a service listens to the sound again and writes a better text with punctuation. Scribe keeps the sound for this only and deletes it right afterwards, after 7 days at the latest.')">
		<fieldset class="choices">
			<legend class="hidden-visually">{{ t('scribe', 'More accurate text after the recording') }}</legend>
			<NcCheckboxRadioSwitch
				v-for="choice in choices"
				:key="choice.value"
				type="radio"
				name="scribe-speech"
				:value="choice.value"
				:model-value="source"
				:disabled="choice.disabled"
				:description="choice.description"
				@update:model-value="choose">
				{{ choice.name }}
			</NcCheckboxRadioSwitch>
		</fieldset>

		<form v-if="source === 'server'" class="speech" @submit.prevent="saveServer">
			<NcTextField
				v-model="url"
				:label="t('scribe', 'Address')"
				placeholder="https://whisper.example.org/v1"
				:error="urlError !== ''"
				:helper-text="urlError || t('scribe', 'A server with the OpenAI interface for speech recognition. Servers that process a recording as a whole are more accurate than those for live text. Recordings are sent to this address.')" />
			<NcPasswordField
				v-model="key"
				:label="settings.hasKey ? t('scribe', 'API key (saved, enter to change)') : t('scribe', 'API key (if needed)')"
				autocomplete="off" />
			<NcTextField
				v-model="model"
				:label="t('scribe', 'Model (if needed)')"
				placeholder="whisper-1" />
			<div class="speech__actions">
				<NcButton type="submit" variant="primary" :disabled="state === 'busy' || !url.trim()">
					{{ t('scribe', 'Save and test') }}
				</NcButton>
				<NcButton v-if="settings.hasKey" :disabled="state === 'busy'" @click="removeKey">
					{{ t('scribe', 'Remove API key') }}
				</NcButton>
			</div>
			<p class="speech__state" role="status">
				<NcLoadingIcon v-if="state === 'busy'" :size="20" />
				{{ stateText }}
			</p>
		</form>
	</NcSettingsSection>
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import axios from '@nextcloud/axios'
import { showError, showSuccess } from '@nextcloud/dialogs'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { NcButton, NcCheckboxRadioSwitch, NcLoadingIcon, NcPasswordField, NcSettingsSection, NcTextField } from '@nextcloud/vue'
import { error } from '../utils/logger.js'

const config = loadState('scribe', 'config', {})
const settings = reactive({ source: 'off', url: '', model: '', hasKey: false, ...config.speech })
const source = ref(settings.source)
const url = ref(settings.url)
const model = ref(settings.model)
const key = ref('')
const urlError = ref('')
/** '' | 'busy' | 'works' | 'problem' | 'key' */
const state = ref('')

const choices = computed(() => [
	{
		value: 'off',
		name: t('scribe', 'Off'),
		description: t('scribe', 'The text from the recording stays as it is. No sound is stored.'),
	},
	{
		value: 'nextcloud',
		name: t('scribe', 'Speech recognition of this Nextcloud'),
		description: config.hasNextcloudSpeech
			? t('scribe', 'Uses the app that offers "Generate subtitles". Its settings decide where the sound is processed. It cannot tell speakers apart by itself.')
			: t('scribe', 'Not available. This needs Nextcloud 35 and an app that offers "Generate subtitles", such as "OpenAI and LocalAI integration".'),
		disabled: !config.hasNextcloudSpeech,
	},
	{
		value: 'server',
		name: t('scribe', 'Own server or service'),
		description: t('scribe', 'Can also tell speakers apart if the server supports it.'),
	},
])

const stateText = computed(() => ({
	busy: t('scribe', 'Testing…'),
	works: t('scribe', 'Works. New recordings get a more accurate text.'),
	problem: t('scribe', 'Saved, but the server does not return text with times. Please check address and model.'),
	key: t('scribe', 'Saved, but the server refuses the API key.'),
}[state.value] ?? ''))

async function save(change) {
	const { data } = await axios.put(generateUrl('/apps/scribe/admin/speech'), change)
	Object.assign(settings, data)
}

async function choose(value) {
	const previous = source.value
	source.value = value
	// The server only counts once it has an address
	if (value === 'server' && !settings.url) return
	try {
		await save({ source: value })
		showSuccess(t('scribe', 'Saved'))
	} catch (err) {
		error('Could not save the speech service', err)
		source.value = previous
		showError(t('scribe', 'The change could not be saved.'))
	}
}

async function saveServer() {
	urlError.value = ''
	state.value = 'busy'
	const change = { source: 'server', url: url.value.trim(), model: model.value.trim() }
	if (key.value.trim()) change.key = key.value.trim()
	try {
		await save(change)
	} catch (err) {
		error('Could not save the speech server', err)
		state.value = ''
		if (err.response?.status === 400) {
			urlError.value = t('scribe', 'This address does not work. Example: https://whisper.example.org/v1')
		} else {
			showError(t('scribe', 'The change could not be saved.'))
		}
		return
	}
	url.value = settings.url
	key.value = ''
	try {
		const { data } = await axios.post(generateUrl('/apps/scribe/admin/speech/check'))
		state.value = data.works ? 'works' : data.isKeyWrong ? 'key' : 'problem'
	} catch (err) {
		error('Could not test the speech server', err)
		state.value = 'problem'
	}
}

async function removeKey() {
	try {
		await save({ key: '' })
		state.value = ''
	} catch (err) {
		error('Could not remove the key', err)
		showError(t('scribe', 'The change could not be saved.'))
	}
}
</script>

<style scoped>
.choices,
.speech {
	max-width: 640px;
}
.choices {
	margin: 0;
	padding: 0;
	border: 0;
}
.speech {
	display: flex;
	flex-direction: column;
	gap: 12px;
	margin-top: 12px;
}
.speech__actions,
.speech__state {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
}
</style>
