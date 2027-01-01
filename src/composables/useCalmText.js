import { onScopeDispose, ref, watch } from 'vue'

/** Of 100 words, 75 changed once more only by a mark or a capital. With this it is 18, and three of four marks are still there while somebody reads. */
const STANDS_MS = 1000

const split = (text) => text.split(/\s+/).filter(Boolean)
const bare = (word) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/**
 * The running text for whoever reads along. While somebody speaks, Chrome moves its commas and full stops about, and with every
 * word large letters change. So a change of only that is shown once it has stood for a moment. Another word is shown at once.
 *
 * Only for the eye: what gets written down is the text as it came.
 *
 * @param {import('vue').Ref<string>} text
 * @returns {import('vue').Ref<string>}
 */
export function useCalmText(text) {
    const calm = ref('')
    let shown = []
    /** Since when each word has looked as it does now */
    let looks = []
    let timer = null

    function look() {
        clearTimeout(timer)
        const now = Date.now()
        const words = split(text.value)
        let isWaiting = false
        shown = words.map((word, i) => {
            if (looks[i]?.word !== word) looks[i] = { word, since: now }
            const old = shown[i]
            const isSame = old !== undefined && old !== word && bare(old) === bare(word)
            if (!isSame || now - looks[i].since >= STANDS_MS) return word
            isWaiting = true
            return old
        })
        looks.length = words.length
        calm.value = shown.join(' ')
        // Nobody may say anything more
        if (isWaiting) timer = setTimeout(look, STANDS_MS)
    }
    watch(text, look, { immediate: true, flush: 'sync' })
    onScopeDispose(() => clearTimeout(timer))

    return calm
}
