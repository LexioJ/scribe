/**
 * Scribe can be installed as an app of its own. Nextcloud puts a manifest into every page; this one takes its place, because it has
 * the shortcuts "New dictation" and "New meeting". See WindowController.php.
 *
 * ManifestMiddleware.php has put it into the page already. This is the way behind it, if Nextcloud writes its page in another way
 * some day. Where it is right it stays untouched, otherwise the browser would load it once more.
 *
 * Beside the page that is open, whatever its address: "/apps/scribe/", "/index.php/apps/scribe/" or in a subfolder. Otherwise the
 * window would belong to another address than the page.
 */
export function useOwnManifest(location = window.location) {
    const link = document.querySelector('link[rel="manifest"]') ?? document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'manifest' }))
    const address = `${location.origin}${location.pathname.replace(/\/*$/, '')}/manifest`
    if (link.href === address) return
    // Only whoever is signed in gets it
    link.crossOrigin = 'use-credentials'
    link.href = address
}

/**
 * The installed app: a window without tabs, and with the address from our manifest. Without that it may be a window of all of
 * Nextcloud, where its bar stays. The same as in src/window.css.
 */
export const isOwnWindow = () => new URLSearchParams(window.location.search).get('window') === 'own' && window.matchMedia?.('(display-mode: standalone), (display-mode: minimal-ui), (display-mode: fullscreen)').matches === true

/**
 * What a shortcut asks for. In a window that is open already, the browser says it here and loads nothing.
 *
 * @param {(address: string) => void} onLaunch
 * @param {(files: File[]) => void} onFiles somebody has opened files of the computer with Scribe
 */
export function listenToLaunches(onLaunch, onFiles = () => {}) {
    window.launchQueue?.setConsumer?.(async ({ targetURL, files }) => {
        if (!files?.length) {
            if (targetURL) onLaunch(targetURL)
            return
        }
        // The browser may not be allowed to read one of them any more
        const readable = (await Promise.all(files.map(file => file.getFile().catch(() => null)))).filter(Boolean)
        if (readable.length) onFiles(readable)
    })
}
