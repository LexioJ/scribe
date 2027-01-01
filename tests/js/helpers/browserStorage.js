/** The browser's own files, its database and its locks, as far as Scribe uses them. A tab that crashes keeps the files, but not what was still being written. */
const missing = () => new DOMException('not there', 'NotFoundError')

class FakeFile {
    kind = 'file'
    content = new Blob([])
    lastModified = Date.now()
    constructor(world) { this.world = world }
    async getFile() { return Object.assign(new Blob([this.content]), { lastModified: this.lastModified, arrayBuffer: async () => await toBuffer(this.content) }) }
    async createWritable() {
        let parts = []
        const { world } = this
        return {
            write: async part => { await world.step(); parts.push(part) },
            close: async () => { await world.step(); this.content = new Blob(parts); this.lastModified = Date.now(); world.written?.() },
            abort: async () => { parts = [] },
        }
    }
}
class FakeFolder {
    kind = 'directory'
    children = new Map()
    constructor(world) { this.world = world }
    async getDirectoryHandle(name, { create = false } = {}) { return this.child(name, create, FakeFolder) }
    async getFileHandle(name, { create = false } = {}) { return this.child(name, create, FakeFile) }
    child(name, create, Kind) {
        if (!this.children.has(name)) {
            if (!create) throw missing()
            this.children.set(name, new Kind(this.world))
        }
        return this.children.get(name)
    }
    async removeEntry(name) { if (!this.children.delete(name)) throw missing() }
    async * entries() { yield * [...this.children] }
    async * keys() { yield * [...this.children.keys()] }
    async * values() { yield * [...this.children.values()] }
}
/** The Blob of jsdom has no arrayBuffer() */
const toBuffer = blob => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(new Uint8Array(reader.result)).buffer)
    reader.onerror = reject
    reader.readAsArrayBuffer(blob)
})

/** @returns {{root: FakeFolder, keys: Map, signOut: () => void, crash: () => void, step: () => Promise<void>}} */
export function createBrowser() {
    const world = {
        step: async () => {}, // replace it to let writing take time, fail or never end
        written: null,
        keys: new Map(),
        locks: new Map(),
        signOut() { world.keys.clear() }, // what Nextcloud does with the databases
        /** Whatever a page asks for from now on never gets an answer. Wait a moment before restart(), until it has come to that. */
        crash() { world.isDown = true; world.locks.clear(); world.step = () => new Promise(() => {}) },
        restart() { world.isDown = false; world.step = async () => {} },
        isDown: false,
    }
    world.root = new FakeFolder(world)
    const request = (work) => {
        const own = {}
        queueMicrotask(() => {
            try { own.result = work(); own.onsuccess?.() } catch (err) { own.error = err; own.onerror?.() }
        })
        return own
    }
    const database = {
        close() {},
        transaction: () => ({ commit() { queueMicrotask(() => queueMicrotask(() => this.oncomplete?.())) }, objectStore: () => ({
            get: name => request(() => world.keys.get(name)),
            add: (value, name) => request(() => { if (world.keys.has(name)) throw new DOMException('there already', 'ConstraintError'); world.keys.set(name, value) }),
            put: (value, name) => request(() => { world.keys.set(name, value) }),
            delete: name => request(() => { world.keys.delete(name) }),
            getAllKeys: () => request(() => [...world.keys.keys()]),
        }) }),
    }
    world.globals = {
        indexedDB: { open: () => request(() => database) },
        navigator: {
            storage: { getDirectory: async () => world.isDown ? new Promise(() => {}) : world.root },
            locks: { request: async (name, options, work) => {
                if (world.isDown) return new Promise(() => {})
                if (world.locks.has(name)) return work(null)
                const own = {}
                world.locks.set(name, own)
                try { return await work(own) } finally { if (world.locks.get(name) === own) world.locks.delete(name) }
            } },
        },
    }
    return world
}
