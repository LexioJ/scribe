/** The part of the server for notes several people work on, see CallNotesService and CallNotesController */
export function createFakeNotesServer() {
    const rows = new Map() // id → { token, version, state, audience, isRunning, fileId, elapsed }
    const calls = []
    const server = {
        rows,
        calls,
        delayMs: 0,
        isDown: false,
        /** (method, url, body) → true: the server does it, but its answer gets lost */
        loses: () => false,
        /** Changes of the notes */
        refuses: false,
        /** The administrators do not allow others to edit the document */
        refusesHelp: false,
        /** What GET /api/talk/{token} answers */
        talk: { hasAi: false, summaryBot: null, transcript: null },
        /** What GET /api/talk/{token}/agenda answers, see agendaKeeper.js. It has nothing to do with the notes, and is not counted. */
        agenda: { isActive: false, items: [] },
        /** Somebody else is allowed to work on the notes of this call */
        open(id, values = {}) {
            rows.set(id, { token: 'room', version: 1, state: null, audience: 'all', isRunning: true, fileId: 7, title: 'Anruf', elapsed: 60, ...values })
            return rows.get(id)
        },
    }

    const answer = (status, data = {}) => ({ status, data: structuredClone(data) })
    function handle(method, url, body, params) {
        const [, id, action] = url.match(/\/call-notes\/(\d+)(\/join)?$/) ?? []
        const row = rows.get(Number(id))
        if (id && (!row || row.audience === 'none')) return answer(404)
        if (body?.state && (server.refuses || body.state.suggestions.some(({ text }) => text === 'refuse this'))) return answer(400)
        if (action) return server.refusesHelp ? answer(403) : answer(200, { fileId: row.fileId, title: row.title, elapsed: row.elapsed })
        if (id && method === 'get') {
            const { version, isRunning, state } = row
            return answer(200, { version, isRunning, ...(params.version !== version && { state }) })
        }
        if (id) {
            if (body.version !== row.version) return answer(409, { version: row.version, state: row.state })
            row.state = structuredClone(body.state)
            row.version++
            return answer(200, { version: row.version })
        }
        const [, token, isTranscript] = url.match(/\/talk\/(\w+)(\/transcript)?$/) ?? []
        if (token && !isTranscript) return answer(200, server.talk)
        const fileId = body?.fileId ?? params.fileId
        const isOwn = ([, own]) => own.token === token && own.fileId === fileId
        if (method === 'delete') {
            [...rows].filter(isOwn).forEach(([key]) => rows.delete(key))
            return answer(200)
        }
        if (token) {
            const [key] = [...rows].find(isOwn) ?? [rows.size + 1]
            const own = rows.get(key) ?? server.open(key, { token, fileId })
            Object.assign(own, { elapsed: body.elapsed, audience: body.audience, isRunning: !body.isFinished })
            const last = body.audience === 'none' ? own.state : null
            if (last) Object.assign(own, { state: null, version: own.version + 1 })
            return answer(200, { id: key, state: last })
        }
        throw new Error(`The server does not know ${method} ${url}`)
    }

    async function request(method, url, body, { params = {}, validateStatus = status => status < 300 } = {}) {
        if (url.endsWith('/agenda')) return answer(200, server.agenda)
        calls.push([method, url, body])
        // It answers in the order of arrival, but the answer needs its time
        if (server.delayMs) await new Promise(resolve => setTimeout(resolve, server.delayMs))
        if (server.isDown) throw new Error('Network Error')
        const response = handle(method, url, body && JSON.parse(JSON.stringify(body)), params)
        if (server.delayMs) await new Promise(resolve => setTimeout(resolve, server.delayMs))
        if (server.loses(method, url, body)) throw new Error('Network Error')
        if (!validateStatus(response.status)) throw Object.assign(new Error(`Status ${response.status}`), { response })
        return response
    }
    server.axios = {
        get: (url, options) => request('get', url, undefined, options),
        delete: (url, options) => request('delete', url, undefined, options),
        put: (url, body, options) => request('put', url, body, options),
        post: (url, body, options) => request('post', url, body, options),
    }
    return server
}
