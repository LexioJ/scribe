import { onBeforeUpdate, onUpdated } from 'vue'

/**
 * When a list changes its order, the browser takes the focus away from what is moved. Whoever is typing there
 * would go on typing into the page of Talk, where single letters switch the microphone or the camera.
 *
 * @param {import('vue').Ref<HTMLElement|null>} root the list
 */
export function useSteadyFocus(root) {
    let focused = null
    onBeforeUpdate(() => { focused = root.value?.contains(document.activeElement) ? document.activeElement : null })
    onUpdated(() => {
        if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true })
        focused = null
    })
}
