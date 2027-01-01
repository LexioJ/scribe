/*
 * On every page of the platform for whoever is signed in, and on the page for signing in, see KeyListener.php. As it is, not a part of
 * any other script: it runs everywhere, so the less is in it the better.
 *
 * With the keys in this browser, a page of Scribe and recordings that wait can be opened without the server. They have to go as soon
 * as somebody signs out. Nextcloud empties the browser on its own page for signing in (/login?clear=1), and Edge and Firefox do it
 * if the server says so. With SAML or OpenID Connect nobody gets there: signing out leads to another server, which says nothing.
 *
 * Nothing here holds up the sign-out. Whoever stays signed in after all gets a new key with the next visit of Scribe, and the server
 * opens what waits.
 */
(() => {
    const root = window._oc_webroot ?? ''
    /** Whose keys lie here, see markKeys() in utils/journal.js */
    const MARK = `scribe_keys_of(${root})`
    const user = document.head.dataset.user || null

    function readMark() {
        try {
            return localStorage.getItem(MARK)
        } catch {
            return null
        }
    }
    const asPromise = (request) => new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = request.onblocked = () => reject(request.error)
    })
    /** @returns {Promise<IDBDatabase>} rejects if there is none, and makes none */
    async function openKeys() {
        const opening = indexedDB.open('scribe-device')
        opening.onupgradeneeded = () => opening.transaction.abort()
        const database = await asPromise(opening)
        database.onversionchange = () => database.close()
        return database
    }
    /** Whether the server can open a recording again. If not, this key is the only way to it. */
    async function hasOther(id) {
        try {
            const folder = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('scribe-unsent')).getDirectoryHandle(id)
            return (await (await folder.getFileHandle('server')).getFile()).size > 0
        } catch (err) {
            // Without its recording a key is worth nothing
            return err?.name === 'NotFoundError' && !await isThere(id)
        }
    }
    async function isThere(id) {
        try {
            await (await (await navigator.storage.getDirectory()).getDirectoryHandle('scribe-unsent')).getDirectoryHandle(id)
            return true
        } catch {
            return false
        }
    }
    async function drop(database, names) {
        if (!names.length) return
        const work = database.transaction('keys', 'readwrite')
        for (const name of names) work.objectStore('keys').delete(name)
        // Now, and not when the page has time for it: it may be gone by then
        work.commit?.()
        await new Promise((resolve) => { work.oncomplete = work.onabort = work.onerror = resolve })
    }
    /** @param {boolean} [isSure] false: the mark is missing. After a crash it may never have reached the disk, but what lies beside the keys has. */
    async function forget(isSure = true) {
        let database
        try {
            database = await openKeys()
            if (!isSure && user !== null && await asPromise(database.transaction('keys').objectStore('keys').get(`whose(${root})`)) === user) {
                localStorage.setItem(MARK, user)
                return
            }
            const names = (await asPromise(database.transaction('keys').objectStore('keys').getAllKeys())).map(String)
            // At once: nothing gets lost with it
            await drop(database, names.filter(name => name.startsWith(`page(${root})/`)))
            // Several Nextclouds may lie below one address
            const recordings = names.filter(name => !/^(?:page|whose)\(/.test(name) && name.split('/').slice(2).join('/') === root)
            const isOpen = await Promise.all(recordings.map(name => hasOther(name.split('/')[1])))
            await drop(database, recordings.filter((name, i) => isOpen[i]))
            if (isOpen.every(Boolean)) await drop(database, names.filter(name => name === `whose(${root})`))
        } catch {
            // There is none, or the next page tries it again
        } finally {
            database?.close()
        }
    }
    function signOut() {
        try {
            // The other tabs hear of it, and do the same in case this page is gone too soon
            localStorage.setItem(MARK, '')
        } catch { /* then only this one */ }
        forget()
    }

    /** The address in the menu, which SAML and OpenID Connect replace by their own */
    function menuAddress() {
        try {
            return new URL(JSON.parse(atob(document.getElementById('initial-state-core-settingsNavEntries').value)).logout.href, window.location.href).pathname
        } catch {
            return null
        }
    }
    function isSignOut(address) {
        const { origin, pathname } = new URL(address, window.location.href)
        return origin === window.location.origin && (pathname.replace(/\/index\.php(?=\/)/, '') === `${root}/logout` || pathname === menuAddress())
    }
    // Behind everybody else: Scribe may ask first whether somebody really wants to
    const onClick = (event) => {
        const link = event.target.closest?.('a[href]')
        if (link && !event.defaultPrevented && isSignOut(link.href)) signOut()
    }
    window.addEventListener('click', onClick)
    window.addEventListener('auxclick', onClick)
    // Also a script that signs out whoever sits still. Not every browser has it.
    window.navigation?.addEventListener?.('navigate', (event) => { if (!event.defaultPrevented && isSignOut(event.destination.url)) signOut() })
    window.addEventListener('storage', ({ key, newValue }) => { if (key === MARK && !newValue) forget() })

    // The session is over, or somebody else has signed in
    const mark = readMark()
    if (user === null || mark !== user) forget(mark !== null)
})()
