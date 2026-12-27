import { ref, watch } from 'vue'

/** With so many entries the beginning is out of sight at the end */
const LONG = 5

/**
 * Whether a list is so long that people should go on at its end, instead of going back to its beginning.
 * It stays long while it gets shorter: otherwise what stands below it would vanish while somebody clears up.
 *
 * @param {() => number|null} count null: there is no list
 */
export function useLongList(count) {
    const isLong = ref(false)
    watch(count, (now) => { isLong.value = now !== null && (isLong.value || now >= LONG) }, { immediate: true })
    return isLong
}
