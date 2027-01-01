<template>
	<ul class="checks">
		<li v-for="check in checks" :key="check.id" class="check" :data-check="check.id" :data-state="check.state">
			<NcLoadingIcon v-if="check.state === 'busy'" :size="20" />
			<CheckIcon v-else-if="check.state === 'ok'" class="check__ok" :size="20" />
			<HintIcon v-else-if="check.state === 'hint'" class="check__hint" :size="20" />
			<AlertIcon v-else class="check__problem" :size="20" />
			<div class="check__text">
				<strong>{{ check.name }}</strong>
				<p>{{ check.text }}</p>
			</div>
			<NcButton v-for="{ label, run } in [check.action, check.otherAction].filter(Boolean)" :key="label" @click="run">
				{{ label }}
			</NcButton>
		</li>
	</ul>
</template>

<script setup>
import { NcButton, NcLoadingIcon } from '@nextcloud/vue'
import AlertIcon from 'vue-material-design-icons/AlertCircleOutline.vue'
import CheckIcon from 'vue-material-design-icons/Check.vue'
import HintIcon from 'vue-material-design-icons/InformationOutline.vue'

defineProps({
	/** @type {Array<{id: string, name: string, text: string, state: 'busy'|'ok'|'hint'|'problem', action?: {label: string, run: () => void}, otherAction?: {label: string, run: () => void}}>} */
	checks: { type: Array, required: true },
})
</script>

<style scoped>
.checks {
	max-width: 640px;
}
.check {
	display: flex;
	flex-wrap: wrap;
	align-items: flex-start;
	gap: 8px 12px;
	padding: 8px 0;
}
.check__text {
	flex: 1 1 260px;
	overflow-wrap: anywhere;
}
.check__text p,
.check__hint {
	color: var(--color-text-maxcontrast);
}
.check__ok {
	color: var(--color-element-success, var(--color-success));
}
.check__problem {
	color: var(--color-element-error, var(--color-error));
}
</style>
