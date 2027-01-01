/*
 * Takes the place of offlineWorker.js if the administrators do not want it, or if one was faulty: browsers look for a new
 * version with every visit, beside any worker they have. It goes, deletes what was kept, and handles no request.
 *
 * It goes first and tidies up afterwards: while an activation waits for something, the browser holds back every page and does not
 * even look for another worker.
 */
// Only what belongs to this Nextcloud, see webRoot.js
const ROOT = new URL(self.registration.scope).pathname.replace(/(?:\/index\.php)?\/apps\/scribe\/?$/, '')
async function tidyUp() {
    for (const name of await caches.keys()) if (name === `scribe-offline(${ROOT})` || name.startsWith(`scribe-offline-parts(${ROOT})-`)) await caches.delete(name)
}
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(Promise.race([
    self.registration.unregister().then(tidyUp),
    new Promise(resolve => setTimeout(resolve, 5000)),
])))
