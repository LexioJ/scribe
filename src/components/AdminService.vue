<template>
	<NcSettingsSection
		:name="name"
		:description="description">
		<fieldset ref="root" class="choices">
			<legend class="hidden-visually">{{ name }}</legend>
			<NcCheckboxRadioSwitch
				v-for="choice in list"
				:key="choice.value"
				type="radio"
				:name="`scribe-${path}`"
				:value="choice.value"
				:model-value="source"
				:disabled="choice.disabled"
				:description="choice.description"
				@update:model-value="choose">
				{{ choice.name }}<template v-if="choice.waits && choice.value === source">{{ ' ' }}<span class="waits">{{ choice.waits }}</span></template>
			</NcCheckboxRadioSwitch>
		</fieldset>
		<p v-if="needsAiSettings" class="ai-settings">
			<a :href="aiSettings.url" target="_blank">{{ t('scribe', 'Administration settings → {name}', { name: aiSettings.name }, undefined, plain) }} <span aria-hidden="true">↗</span><span class="hidden-visually"> {{ t('scribe', '(new tab)') }}</span></a>
		</p>

		<div v-if="canTestNextcloud" class="server__actions">
			<NcButton :disabled="state === 'busy'" @click="test">{{ t('scribe', 'Test with a short sound') }}</NcButton>
			<span>{{ t('scribe', 'Two tones, no voice.') }}</span>
		</div>

		<form v-if="source === 'server'" class="server" @submit.prevent="saveServer">
			<NcTextField
				v-model="url"
				:label="t('scribe', 'Address')"
				:placeholder="exampleUrl"
				:error="urlError !== ''"
				:helper-text="urlError || `${urlHint} ${t('scribe', '“OpenAI interface” is only the name of a common standard. Nothing goes to the company OpenAI unless you enter its address.')}`" />
			<NcPasswordField
				v-model="key"
				:label="settings.hasKey ? t('scribe', 'API key (saved, enter to change)') : t('scribe', 'API key (if needed)')"
				autocomplete="off" />
			<NcTextField
				v-model="model"
				:label="t('scribe', 'Model (if needed)')"
				:placeholder="exampleModel" />
			<div class="server__actions">
				<NcButton type="submit" variant="primary" :disabled="state === 'busy' || !url.trim()">
					{{ t('scribe', 'Save and test') }}
				</NcButton>
				<NcButton v-if="settings.hasKey" :disabled="state === 'busy'" @click="removeKey">
					{{ t('scribe', 'Remove API key') }}
				</NcButton>
			</div>
		</form>
		<!-- Whoever chooses something else may come back, so it is kept. But they have to know. -->
		<p v-else-if="keptText" class="server__actions kept">
			<span>{{ keptText }}</span>
			<NcButton :disabled="state === 'busy'" @click="removeServer">{{ t('scribe', 'Remove') }}</NcButton>
		</p>
		<!-- Always there, otherwise screen readers do not read it -->
		<div ref="result" class="server__result" role="status">
			<p v-if="state === 'busy'" class="server__actions"><NcLoadingIcon :size="20" /> {{ stateText }}</p>
			<NcNoteCard v-else-if="state" :type="state === 'works' ? 'success' : 'warning'">{{ stateText }}</NcNoteCard>
		</div>
	</NcSettingsSection>
</template>

<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue'
import axios from '@nextcloud/axios'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { NcButton, NcCheckboxRadioSwitch, NcLoadingIcon, NcNoteCard, NcPasswordField, NcSettingsSection, NcTextField } from '@nextcloud/vue'
import { focusOn } from '../utils/focus.js'
import { error } from '../utils/logger.js'
import { announce } from '../utils/announce.js'
import { tell, tellError } from '../utils/tell.js'

/**
 * Which service does a task: none, one of Nextcloud, or an own server with the OpenAI interface. The same for speech
 * (AdminSpeech) and texts (AdminText), so whoever knows one of them knows the other.
 */
const props = defineProps({
	name: { type: String, required: true },
	description: { type: String, required: true },
	/** Of the routes, "speech" or "text" */
	path: { type: String, required: true },
	/** { source, url, model, hasKey } as the server has it */
	saved: { type: Object, required: true },
	/** Of the radio buttons: { off, nextcloud, server }, each with name, description and perhaps disabled, or what it waits for while it is chosen */
	choices: { type: Object, required: true },
	exampleUrl: { type: String, required: true },
	exampleModel: { type: String, required: true },
	/** Says where the data goes */
	urlHint: { type: String, required: true },
	/** After a test: { works, answer }, and what else can be wrong with this service */
	results: { type: Object, required: true },
	/** What Nextcloud offers for it, see NextcloudTasks.php */
	nextcloudState: { type: String, required: true },
	/** Where administrators change that: { name, url }. The name is the one that stands there, it has changed before. */
	aiSettings: { type: Object, required: true },
	/** Whether the server can try out the service of Nextcloud as well */
	testsNextcloud: { type: Boolean, default: false },
})

const plain = { escape: false, sanitize: false } // Vue escapes text itself

const settings = reactive({ ...props.saved })
const source = ref(settings.source)
const url = ref(settings.url)
const model = ref(settings.model)
const root = ref(null)
const key = ref('')
const urlError = ref('')
/** '' | 'busy' | 'works' | 'failed', or what is wrong, see ServiceCheck.php */
const state = ref('')
/** Of an error of the server */
const status = ref(0)
const result = ref(null)

const list = computed(() => ['off', 'nextcloud', 'server'].map(value => ({ value, ...props.choices[value] })))

const needsAiSettings = computed(() => !['ready', 'soon'].includes(props.nextcloudState))
const canTestNextcloud = computed(() => props.testsNextcloud && source.value === 'nextcloud' && props.nextcloudState === 'ready')

const modelText = () => settings.model
	? t('scribe', 'Saved, but the server does not know the model “{model}”.', { model: settings.model }, undefined, plain)
	: t('scribe', 'Saved, but the server needs the name of a model.')
/** What is wrong, and never what the server says about it: that may repeat a text */
const stateText = computed(() => ({
	busy: t('scribe', 'Testing…'),
	key: t('scribe', 'Saved, but the server refuses the API key.'),
	model: modelText(),
	notFound: settings.model
		? t('scribe', 'Saved, but the server finds nothing there. Either the address is not quite right, or it does not know the model “{model}”.', { model: settings.model }, undefined, plain)
		: t('scribe', 'Saved, but the server finds nothing there. Either the address is not quite right, or it needs the name of a model.'),
	away: t('scribe', 'Saved, but nothing answers at this address. Please check the address, and whether the server is running and Nextcloud can reach it.'),
	slow: t('scribe', 'Saved, but the server did not answer in time. Maybe it is still loading the model. Please try again in a moment.'),
	certificate: t('scribe', 'Saved, but Nextcloud cannot verify the certificate of the server.'),
	status: t('scribe', 'Saved, but the server reports an error ({status}). Its log may say more.', { status: status.value }),
	failed: t('scribe', 'The test could not be finished. Please try again.'),
	...props.results,
}[state.value] ?? ''))

// The result appears below the buttons, and in a small window that was out of sight
watch(state, async (now) => {
	if (!now) return
	await nextTick()
	result.value?.scrollIntoView?.({ block: 'nearest' })
})

// Somebody has switched it on elsewhere and waits here
watch(() => props.nextcloudState, (now) => {
	state.value = ''
	const choice = props.choices.nextcloud
	announce(`${choice.name}: ${choice.description}`)
})

async function save(change) {
	const { data } = await axios.put(generateUrl(`/apps/scribe/admin/${props.path}`), change)
	Object.assign(settings, data)
}

async function choose(value) {
	const previous = source.value
	source.value = value
	state.value = ''
	// The server only counts once it has an address
	if (value === 'server' && !settings.url) return
	try {
		await save({ source: value })
		tell(t('scribe', 'Saved'))
	} catch (err) {
		error(`Could not save the service for ${props.path}`, err)
		source.value = previous
		tellError(t('scribe', 'The change could not be saved.'))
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
		error(`Could not save the server for ${props.path}`, err)
		state.value = ''
		if (err.response?.status === 400) {
			urlError.value = t('scribe', 'This address does not work. Example: {url}', { url: props.exampleUrl }, undefined, { escape: false, sanitize: false })
		} else {
			tellError(t('scribe', 'The change could not be saved.'))
		}
		return
	}
	url.value = settings.url
	key.value = ''
	await test()
}

async function test() {
	state.value = 'busy'
	try {
		const { data } = await axios.post(generateUrl(`/apps/scribe/admin/${props.path}/check`))
		status.value = data.status ?? 0
		state.value = data.works ? 'works' : data.problem
	} catch (err) {
		error(`Could not test the service for ${props.path}`, err)
		state.value = 'failed'
	}
}

const keptText = computed(() => {
	const { url: address, hasKey } = settings
	if (!address) return hasKey ? t('scribe', 'Still saved: an API key.') : ''
	return hasKey
		? t('scribe', 'Still saved: {address}, with its API key.', { address }, undefined, plain)
		: t('scribe', 'Still saved: {address}', { address }, undefined, plain)
})
async function removeServer() {
	try {
		await save({ url: '', model: '', key: '' })
		url.value = model.value = ''
		await nextTick()
		tell(t('scribe', 'Removed'))
		focusOn(root.value?.querySelector('input:checked'))
	} catch (err) {
		error('Could not remove the server', err)
		tellError(t('scribe', 'The change could not be saved.'))
	}
}

async function removeKey() {
	try {
		await save({ key: '' })
		state.value = ''
	} catch (err) {
		error('Could not remove the key', err)
		tellError(t('scribe', 'The change could not be saved.'))
	}
}
</script>

<style scoped>
.choices,
.server {
	max-width: 640px;
}
.choices {
	margin: 0;
	padding: 0;
	border: 0;
}
.waits {
	display: inline-block;
	margin-inline-start: 4px;
	padding: 0 8px;
	border: 1px solid var(--color-border-maxcontrast);
	border-radius: var(--border-radius-pill, 100px);
	font-size: .9em;
}
.server {
	display: flex;
	flex-direction: column;
	gap: 12px;
	margin-top: 12px;
}
.ai-settings {
	margin: 4px 0 0;
}
.ai-settings a {
	text-decoration: underline;
}
.server__result {
	max-width: 640px;
	/* Not right at the edge of the window */
	scroll-margin: 24px;
}
.server__actions {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	margin-top: 4px;
}
</style>
