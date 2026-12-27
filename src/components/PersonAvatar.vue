<template>
	<NcAvatar
		v-if="userId !== null || url"
		class="avatar"
		:user="userId ?? undefined"
		:url="userId === null ? url : undefined"
		:display-name="name"
		:size="size"
		disable-menu
		hide-status
		aria-hidden="true" />
	<span v-else class="avatar avatar--letters" :style="{ width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.42}px` }" aria-hidden="true">
		<slot>{{ initials(name) }}</slot>
	</span>
</template>

<script setup>
import { NcAvatar } from '@nextcloud/vue'

defineProps({
	name: { type: String, required: true },
	userId: { type: String, default: null },
	/** Picture of a contact without an account */
	url: { type: String, default: null },
	size: { type: Number, default: 28 },
})

function initials(name) {
	const words = name.trim().split(/\s+/)
	return ([...words[0]][0] + (words.length > 1 ? [...words.at(-1)][0] : '')).toUpperCase()
}
</script>

<style scoped>
.avatar {
	flex: none;
}
.avatar--letters {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	border-radius: 50%;
	background: var(--color-background-dark);
	color: var(--color-main-text);
	font-weight: 600;
}
</style>
