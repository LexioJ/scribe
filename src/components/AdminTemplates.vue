<template>
	<NcSettingsSection
		:name="t('scribe', 'Templates for minutes')"
		:description="t('scribe', 'Word documents with your letterhead and placeholders such as {example}. Scribe fills them and leaves the design as it is.', { example: EXAMPLES.simple })">
		<NcLoadingIcon v-if="templates === null && !hasFailed" :size="32" />
		<NcNoteCard v-else-if="hasFailed" type="error">
			{{ t('scribe', 'The templates could not be loaded. Please try again later.') }}
		</NcNoteCard>
		<template v-else>
			<ul class="templates">
				<li v-for="template in templates" :key="template.id" class="template">
					<div class="template__text">
						<strong>{{ template.name }}</strong>
						<span v-if="template.isExample" class="template__note">{{ t('scribe', '(example, offered until you add your own)') }}</span>
						<p>{{ template.placeholders.map(({ name }) => name).join(', ') }}</p>
						<NcNoteCard v-if="unknown(template).length" type="warning">
							{{ t('scribe', 'Scribe does not know {names}. Is it a typing error? Otherwise add an instruction for the AI, for example {example}.', { names: unknown(template).join(', '), example: EXAMPLES.own }) }}
						</NcNoteCard>
					</div>
					<NcButton :href="templateUrl(template)" :aria-label="t('scribe', 'Download {name}', { name: template.name })">
						{{ t('scribe', 'Download') }}
					</NcButton>
					<NcButton
						v-if="!template.isExample"
						variant="tertiary"
						:aria-label="t('scribe', 'Delete {name}', { name: template.name })"
						@click="toDelete = template">
						{{ t('scribe', 'Delete') }}
					</NcButton>
				</li>
			</ul>
			<NcButton :disabled="isUploading" @click="input.click()">
				{{ isUploading ? t('scribe', 'Uploading…') : t('scribe', 'Upload templates') }}
			</NcButton>
			<input ref="input" type="file" accept=".docx" multiple hidden @change="upload">
			<p class="hint">
				{{ t('scribe', 'You can add as many as you like. Users choose one when they create minutes. A template with the same file name is replaced.') }}
			</p>
			<NcNoteCard v-for="problem in problems" :key="problem" type="error">{{ problem }}</NcNoteCard>

			<details class="help">
				<summary>{{ t('scribe', 'Which placeholders are there?') }}</summary>
				<ul>
					<li>{{ t('scribe', 'Taken from the transcript: {names}', { names: EXAMPLES.facts }) }}</li>
					<li>{{ t('scribe', 'Written by the AI: {names}', { names: EXAMPLES.ai }) }}</li>
					<li>{{ t('scribe', 'From the overview of a recording or a call in Talk, then without AI: {names}', { names: EXAMPLES.notes }) }}</li>
					<li>{{ t('scribe', 'Your own sections: {example}', { example: EXAMPLES.own }) }}</li>
				</ul>
				<p>{{ t('scribe', 'Put a placeholder into a bullet point to get a list.') }}</p>
			</details>
		</template>

		<NcDialog
			v-if="toDelete"
			:name="t('scribe', 'Delete template?')"
			:message="t('scribe', '{name} is deleted for everyone. Minutes already created stay.', { name: toDelete.name }, undefined, { escape: false, sanitize: false })"
			:buttons="[
				{ label: t('scribe', 'Cancel'), callback: () => {} },
				{ label: t('scribe', 'Delete'), variant: 'error', callback: remove },
			]"
			@closing="toDelete = null" />
	</NcSettingsSection>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import axios from '@nextcloud/axios'
import { getLanguage, translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { NcButton, NcDialog, NcLoadingIcon, NcNoteCard, NcSettingsSection } from '@nextcloud/vue'
import { error } from '../utils/logger.js'
import { placeholderKind } from '../utils/minutes.js'
import { tellError } from '../utils/tell.js'

// Kept out of the template, where Vue would read the braces as its own
const EXAMPLES = getLanguage().startsWith('de')
	? {
		simple: '{{Beschlüsse}}',
		facts: '{{Titel}}, {{Datum}}, {{Uhrzeit}}, {{Beginn}}, {{Ende}}, {{Dauer}}, {{Teilnehmende}}, {{Transkript}}',
		ai: '{{Zusammenfassung}}, {{Beschlüsse}}, {{Aufgaben}}, {{Offene Punkte}}',
		notes: '{{Beschlüsse}}, {{Aufgaben}}, {{Offene Punkte}}, {{Notizen}}',
		own: '{{Nächster Termin: Wann trifft sich die Gruppe wieder?}}',
	}
	: {
		simple: '{{Decisions}}',
		facts: '{{Title}}, {{Date}}, {{Time}}, {{Start}}, {{End}}, {{Duration}}, {{Participants}}, {{Transcript}}',
		ai: '{{Summary}}, {{Decisions}}, {{Tasks}}, {{Open points}}',
		notes: '{{Decisions}}, {{Tasks}}, {{Open points}}, {{Notes}}',
		own: '{{Next meeting: When does the group meet again?}}',
	}

const templates = ref(null)
const hasFailed = ref(false)
const isUploading = ref(false)
const problems = ref([])
const toDelete = ref(null)
const input = ref(null)

const templateUrl = ({ id }) => generateUrl('/apps/scribe/admin/templates/{id}', { id })
const unknown = ({ placeholders }) => placeholders.filter(item => placeholderKind(item).kind === 'manual').map(({ name }) => name)

onMounted(async () => {
	try {
		templates.value = (await axios.get(generateUrl('/apps/scribe/api/templates'))).data.templates
	} catch (err) {
		error('Could not load templates', err)
		hasFailed.value = true
	}
})

async function upload(event) {
	const files = [...event.target.files]
	event.target.value = '' // choosing the same file again must work
	isUploading.value = true
	problems.value = []
	// One after the other: the answer to the last one is the complete list
	for (const file of files) {
		const form = new FormData()
		form.append('template', file)
		try {
			templates.value = (await axios.post(generateUrl('/apps/scribe/admin/templates'), form)).data.templates
		} catch (err) {
			error('Could not upload template', err)
			problems.value.push(`${file.name}: ${explain(err)}`)
		}
	}
	isUploading.value = false
}

function explain(err) {
	return {
		'The document has no placeholders': t('scribe', 'This document has no placeholders.'),
		'Documents with macros are not allowed': t('scribe', 'Documents with macros are not allowed.'),
		'The document is too large': t('scribe', 'This document is too large. Up to 10 MB are possible.'),
	}[err.response?.data?.reason] ?? t('scribe', 'This file could not be used. Please save it in Word as .docx and try again.')
}

async function remove() {
	try {
		templates.value = (await axios.delete(templateUrl(toDelete.value))).data.templates
	} catch (err) {
		error('Could not delete template', err)
		tellError(t('scribe', 'The template could not be deleted.'))
	}
}
</script>

<style scoped>
.templates,
.help {
	max-width: 640px;
}
.template {
	display: flex;
	flex-wrap: wrap;
	align-items: flex-start;
	gap: 8px;
	padding: 8px 0;
}
.template__text {
	flex: 1 1 260px;
	overflow-wrap: anywhere;
}
.template__note {
	margin-inline-start: 6px;
}
.template__text p,
.hint {
	color: var(--color-text-maxcontrast);
}
.hint {
	margin-top: 4px;
}
.help {
	margin-top: 12px;
}
.help summary {
	cursor: pointer;
}
.help ul {
	margin: 8px 0;
	padding-inline-start: 20px;
	list-style: disc;
}
</style>
