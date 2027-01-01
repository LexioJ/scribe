/*
 * Only while the administrators have switched off opening Scribe without a connection: takes our worker away on any page of the
 * platform, see NoWorkerListener.php. One that hangs keeps the pages of Scribe from opening, and the right one from taking over.
 * Every other worker stays, that of another Nextcloud below the same address as well.
 */
(async () => {
    const root = window._oc_webroot ?? ''
    const own = ['', '/index.php'].map(index => `${window.location.origin}${root}${index}/apps/scribe/worker`)
    try {
        for (const registration of await navigator.serviceWorker?.getRegistrations() ?? []) {
            const workers = [registration.active, registration.waiting, registration.installing]
            if (workers.some(worker => own.includes(worker?.scriptURL))) await registration.unregister()
        }
        for (const name of await window.caches?.keys() ?? []) if (name === `scribe-offline(${root})` || name.startsWith(`scribe-offline-parts(${root})-`)) await window.caches.delete(name)
    } catch {
        // The next page tries it again
    }
})()
