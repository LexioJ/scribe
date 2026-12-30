import { nextTick, ref } from 'vue'

/**
 * For whoever does not see the messages of Nextcloud: these appear together with their text, and then no screen reader
 * reads them. Every page has this in an element that is always there: App, TalkTab, AdminSettings, PersonalSettings.
 */
export const announcement = ref('')

/** Also if the same is said twice */
export async function announce(words) {
    announcement.value = ''
    await nextTick()
    announcement.value = words
}
