import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const axios = vi.hoisted(() => ({ get: vi.fn() }))
const session = vi.hoisted(() => ({ makeSure: vi.fn(async () => {}) }))
vi.mock('../../src/utils/session.js', () => session)
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/auth', () => ({ getRequestToken: () => 'token' }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateOcsUrl: (path, vars) => `/ocs/v2.php${path.replace('{token}', vars.token)}` }))

import { createFakeTalk, participant, soundTrack } from './fakeTalk.js'
import { openCall, openConversation, watchTalk } from '../../src/talk/talkCall.js'

let talk
function start(options) {
    talk = createFakeTalk(options)
    window.OCA = { Talk: { SimpleWebRTC: talk } }
}
const answer = (data) => axios.get.mockResolvedValue({ data: { ocs: { data } } })

beforeEach(() => {
    axios.get.mockReset()
    answer([])
})
afterEach(() => {
    vi.unstubAllGlobals()
    delete window.OCA
})

describe('watching Talk', () => {
    let seen
    let stop
    const go = (path) => window.history.replaceState(null, '', path)
    const pass = (seconds) => vi.advanceTimersByTime(seconds * 1000)
    beforeEach(() => {
        vi.useFakeTimers()
        go('/index.php/apps/spreed/')
        seen = []
        stop = watchTalk(now => seen.push(now))
    })
    afterEach(() => {
        stop()
        go('/')
        vi.useRealTimers()
    })

    it('knows the open conversation, also if Talk is not ready yet', () => {
        pass(2)
        expect(seen).toEqual([])
        go('/index.php/call/abc123#message_7')
        pass(3)
        go('/call/xyz')
        pass(1)
        go('/apps/spreed/')
        pass(1)
        expect(seen).toEqual([{ token: 'abc123', isInCall: false }, { token: 'xyz', isInCall: false }, { token: null, isInCall: false }])
    })

    it('notices beginning and end of a call', () => {
        go('/call/abc')
        start({ token: null })
        pass(1)
        talk.connection.currentCallToken = 'abc'
        pass(3)
        talk.connection.currentCallToken = null
        pass(1)
        expect(seen.map(({ isInCall }) => isInCall)).toEqual([false, true, false])
        stop()
        talk.connection.currentCallToken = 'abc'
        pass(3)
        expect(seen).toHaveLength(3)
    })

    it('stays with a call, wherever the user looks meanwhile', () => {
        go('/call/abc')
        start({ token: 'abc' })
        pass(1)
        go('/call/xyz')
        pass(1)
        talk.connection.currentCallToken = null
        pass(1)
        expect(seen).toEqual([{ token: 'abc', isInCall: true }, { token: 'xyz', isInCall: false }])
    })
})

describe('a conversation without a call', () => {
    it('tells who belongs to it, also those who are not there', async () => {
        const conversation = openConversation('abc')
        answer([participant('users', 'ben', 'Ben Wolf'), participant('users', 'cara', 'Cara', 's1', 's2'), participant('guests', 'f00', 'Gerda'), participant('groups', 'it', 'IT')])
        await conversation.loadPeople()
        expect(conversation.listPeople().map(({ name, user }) => [name, user?.id ?? null])).toEqual([['Ben Wolf', 'ben'], ['Cara', 'cara'], ['Gerda', null]])
        expect(conversation.isActive()).toBe(false)
    })

    it('can be written to', async () => {
        const request = vi.fn(async () => ({ ok: true }))
        vi.stubGlobal('fetch', request)
        await openConversation('abc').sendMessage('Hallo')
        expect(request).toHaveBeenCalledWith('/ocs/v2.php/apps/spreed/api/v1/chat/abc', expect.objectContaining({ method: 'POST', body: expect.stringMatching(/^\{"message":"Hallo","referenceId":"[\da-z]{10,64}"\}$/) }))
        request.mockResolvedValue({ ok: false, status: 403 })
        await expect(openConversation('abc').sendMessage('Hallo')).rejects.toThrow('403')
    })
})

describe('a message whose answer got lost', () => {
    let chat, does
    /** What Talk does with a request, and what somebody in front of it says about it */
    beforeEach(() => {
        chat = []
        does = 'answers'
        vi.stubGlobal('fetch', vi.fn(async (address, { method, body }) => {
            if (does === 'is away') throw new TypeError('Failed to fetch')
            if (method === 'GET') return { ok: true, status: 200, json: async () => ({ ocs: { data: chat } }) }
            if (does === 'refuses') return { ok: false, status: 403 }
            if (does !== 'never arrives') chat.push(JSON.parse(body))
            return does === 'answers' ? { ok: true, status: 201 } : { ok: false, status: 504 }
        }))
    })
    const said = () => chat.map(({ message }) => message)

    it('it stands in the chat: that is all somebody wanted', async () => {
        does = 'answers with 504'
        await openConversation('abc').sendMessage('Beschluss: Saal')
        expect(said()).toEqual(['Beschluss: Saal'])
    })
    it('nobody can look at that moment: whoever presses the button again does not send it twice', async () => {
        const conversation = openConversation('abc')
        fetch.mockImplementationOnce(async (address, { body }) => { chat.push(JSON.parse(body)); does = 'is away'; return { ok: false, status: 504 } })
        await expect(conversation.sendMessage('Beschluss: Kaffee')).rejects.toThrow('504')
        does = 'answers'
        // The form may be another one by then
        await openConversation('abc').sendMessage('Beschluss: Kaffee')
        expect(said()).toEqual(['Beschluss: Kaffee'])
        // The same words later are a new message
        await conversation.sendMessage('Beschluss: Kaffee')
        expect(said()).toHaveLength(2)
    })
    it('it has not arrived: it is sent again, also if it comes twice then it has the same mark', async () => {
        does = 'never arrives'
        const conversation = openConversation('abc')
        await expect(conversation.sendMessage('Beschluss: Tee')).rejects.toThrow('504')
        does = 'answers'
        await conversation.sendMessage('Beschluss: Tee')
        expect(said()).toEqual(['Beschluss: Tee'])
    })
    it('nothing stands in the chat yet: Talk answers with 304, and the message is sent', async () => {
        const conversation = openConversation('abc')
        fetch.mockImplementation(async (address, { method, body }) => method === 'GET' ? { ok: false, status: 304 } : does === 'answers' ? (chat.push(JSON.parse(body)), { ok: true, status: 201 }) : { ok: false, status: 504 })
        does = 'never arrives'
        await expect(conversation.sendMessage('Das Erste')).rejects.toThrow('504')
        does = 'answers'
        await conversation.sendMessage('Das Erste')
        expect(said()).toEqual(['Das Erste'])
    })
    it('a command for a bot notifies nobody, also if it has to be sent again. What people post is told as ever.', async () => {
        const conversation = openConversation('abc')
        does = 'never arrives'
        await expect(conversation.sendMessage('done: 2', { isSilent: true })).rejects.toThrow('504')
        does = 'answers'
        await conversation.sendMessage('done: 2', { isSilent: true })
        await conversation.sendMessage('Beschluss: Saal')
        expect(chat.map(({ message, silent }) => [message, silent])).toEqual([['done: 2', true], ['Beschluss: Saal', undefined]])
    })
    it('what Talk refuses is not looked for', async () => {
        does = 'refuses'
        await expect(openConversation('abc').sendMessage('Hallo')).rejects.toThrow('403')
        expect(fetch).toHaveBeenCalledOnce()
    })
})

describe('the call', () => {
    it('is not offered if Talk has changed inside', () => {
        start()
        delete talk.webrtc.peers
        expect(openCall('abc')).toBeNull()
    })

    it('is over when Talk has left it', () => {
        start()
        const call = openCall('abc')
        expect(call.isActive()).toBe(true)
        talk.connection.currentCallToken = null
        expect(call.isActive()).toBe(false)
    })

    it.each([[true, 'room2', 'room3'], [false, 's2', 's3']])('knows people and guests by name (backend: %s)', async (hasBackend, benSession, gerdaSession) => {
        start({ hasBackend })
        talk.join('s2', benSession)
        talk.join('s3', gerdaSession)
        answer([participant('users', 'ben', 'Ben Wolf', benSession), participant('guests', 'f00', 'Gerda', gerdaSession), participant('groups', 'it', 'IT')])
        const call = openCall('abc')
        await call.loadPeople()
        expect(axios.get).toHaveBeenCalledWith('/ocs/v2.php/apps/spreed/api/v4/room/abc/participants', expect.anything())
        expect(call.personOf('s2')).toEqual({ key: 'users/ben', name: 'Ben Wolf', user: { id: 'ben', displayName: 'Ben Wolf' }, isModerator: false })
        expect(call.personOf('s3')).toMatchObject({ name: 'Gerda', user: null })
        expect(call.personOf('s9')).toBeNull()
        expect(call.listPeople().map(({ name, user }) => [name, user?.id ?? null])).toContainEqual(['Ben Wolf', 'ben'])
        expect(call.listPeople().map(({ name, user }) => [name, user?.id ?? null])).toContainEqual(['Gerda', null])
    })

    it.each([[true, 'room2'], [false, 's2']])('still knows somebody who has left, because their text may come late (backend: %s)', async (hasBackend, benSession) => {
        start({ hasBackend })
        talk.join('s2', benSession)
        answer([participant('guests', 'f00', 'Ben', benSession)])
        const call = openCall('abc')
        await call.loadPeople()
        talk.leave('s2')
        answer([participant('users', 'anna', 'Anna', 'room1')])
        await call.loadPeople() // somebody opens a form
        expect(call.personOf('s2')).toMatchObject({ name: 'Ben' })
        expect(call.listPeople().map(({ name }) => name)).toEqual(['Ben', 'Anna'])
    })

    it('tells who is in the call right now: not whoever has left, and not whoever only reads the chat', async () => {
        start()
        const call = openCall('abc')
        const now = async (...people) => { answer(people); await call.loadPeople(); return call.listPresent().map(({ name }) => name) }
        const [ben, cara, dora] = [['ben', 'Ben', 3], ['cara', 'Cara', 0], ['dora', 'Dora', 1]].map(([id, name, inCall]) => ({ ...participant('users', id, name, `room-${id}`), inCall }))
        expect(call.listPresent()).toEqual([])
        expect(await now(ben, cara)).toEqual(['Ben'])
        expect(await now({ ...ben, inCall: 0 }, cara, dora)).toEqual(['Dora'])
        expect(call.listPeople().map(({ name }) => name)).toContain('Ben') // … who may still have a task
    })

    it('recognizes a guest who comes back', async () => {
        start()
        talk.join('s2', 'room2')
        talk.join('s3', 'room3')
        answer([participant('guests', 'old', 'Gerda', 'room2'), participant('guests', 'new', 'Gerda', 'room3')])
        const call = openCall('abc')
        await call.loadPeople()
        expect(call.personOf('s3').key).toBe(call.personOf('s2').key)
    })

    it('passes on captions with their speaker', () => {
        start()
        const heard = []
        const stop = openCall('abc').onCaption(caption => heard.push(caption))
        talk.caption('s2', 'Guten Morgen')
        talk.connection.emit('message', { type: 'other' })
        talk.caption('s2', 'Guten Morgen.', true)
        stop()
        talk.caption('s2', 'Weiter')
        expect(heard).toEqual([
            { session: 's2', text: 'Guten Morgen', isFinal: false, language: 'de' },
            { session: 's2', text: 'Guten Morgen.', isFinal: true, language: 'de' },
        ])
    })

    it('tells who starts and stops speaking, including oneself', () => {
        start()
        const heard = []
        const stop = openCall('abc').onSpeaking(({ session, isSpeaking }) => heard.push(`${session} ${isSpeaking}`))
        talk.signal('s2', 'speaking')
        talk.signal('s1', 'speaking')
        talk.signal('s2', 'stoppedSpeaking')
        talk.signal('s2', 'audioOff')
        talk.signal('s1', 'stoppedSpeaking')
        stop()
        talk.signal('s2', 'speaking')
        expect(heard).toEqual(['s2 true', 's1 true', 's2 false', 's1 false'])
    })

    describe('somebody who began to speak before anybody asked', () => {
        const listen = (call, heard = []) => {
            call.onSpeaking(({ session, isSpeaking }) => heard.push(`${session} ${isSpeaking}`))
            return heard
        }
        beforeEach(() => {
            start()
            talk.join('s2', 'room2')
            talk.join('s3', 'room3')
        })

        it('is known', () => {
            const call = openCall('abc')
            talk.signal('s2', 'speaking')
            talk.signal('s3', 'speaking')
            talk.signal('s3', 'stoppedSpeaking')
            expect(listen(call)).toEqual(['s2 true'])
        })

        it('is forgotten when they have left meanwhile', () => {
            const call = openCall('abc')
            talk.signal('s2', 'speaking')
            talk.signal('s3', 'speaking')
            talk.leave('s2')
            expect(listen(call)).toEqual(['s3 true'])
        })

        it('may be oneself, even before Scribe has noticed the call', () => {
            talk.webrtc.isSpeaking = () => true
            const call = openCall('abc')
            expect(listen(call)).toEqual(['s1 true'])
            talk.signal('s1', 'stoppedSpeaking')
            talk.webrtc.isSpeaking = () => false
            expect(listen(call)).toEqual([])
        })

        it('does not matter if Talk has changed there', () => {
            const log = vi.spyOn(console, 'error').mockImplementation(() => {})
            talk.webrtc.isSpeaking = () => { throw new Error('changed') }
            const heard = listen(openCall('abc'))
            talk.signal('s2', 'speaking')
            expect(heard).toEqual(['s2 true'])
            log.mockRestore()
        })

        it('is no longer noted after the call', () => {
            openCall('abc')
            expect(talk.count('channelMessage')).toBe(1)
            talk.connection.currentCallToken = null
            talk.signal('s2', 'speaking')
            expect(talk.count('channelMessage')).toBe(0)
            expect(talk.webrtc.count('speaking')).toBe(0)
        })
    })

    it('has the sound of everybody, but not of a shared screen', () => {
        start()
        talk.join('s2', 'room2')
        talk.webrtc.peers.push({ id: 's2', type: 'screen', stream: { getAudioTracks: () => [soundTrack('film')] } })
        talk.webrtc.peers.push({ id: 's3', type: 'video', stream: { getAudioTracks: () => [soundTrack('gone', { readyState: 'ended' })] } })
        expect(openCall('abc').getTracks().map(({ id }) => id)).toEqual(['sound-s2', 'own'])
    })

    it('knows who is still there', () => {
        start()
        talk.join('s2', 'room2')
        const call = openCall('abc')
        expect([call.isPresent('s1'), call.isPresent('s2'), call.isPresent('s3')]).toEqual([true, true, false])
        talk.leave('s2')
        expect(call.isPresent('s2')).toBe(false)
    })

    it('never passes an error of Scribe on to Talk', () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        start()
        const after = vi.fn()
        openCall('abc').onCaption(() => { throw new Error('broken') })
        talk.connection.on('message', after)
        talk.caption('s2', 'Guten Morgen')
        expect(after).toHaveBeenCalled()
        expect(log).toHaveBeenCalled()
        log.mockRestore()
    })
})

describe('several tabs with the same conversation', () => {
    const KEY = 'nextcloud_vol_dGFsaw==_x-nextcloud-talk-session-tab-id'
    const TAB = 'aB3'.repeat(21) + 'x'
    let sent
    beforeEach(() => {
        start()
        sent = vi.fn(async () => ({ ok: true }))
        vi.stubGlobal('fetch', sent)
    })
    afterEach(() => sessionStorage.clear())
    const tabs = () => [...sent.mock.calls, ...axios.get.mock.calls].map(([, options]) => options?.headers?.['X-Nextcloud-Talk-Session-Tab-Id'])
    async function askEverything() {
        const call = openCall('abc')
        await call.requestCaptions()
        await call.setCaptionLanguage('de')
        await call.releaseCaptions()
        await call.sendMessage('Hallo')
        await call.loadPeople()
        await call.getRoom()
    }

    // Otherwise Talk takes any tab it remembers, also a closed one, and refuses the captions
    it('are told apart by Talk with a header, which Scribe has to send as well', async () => {
        sessionStorage.setItem('something', 'else')
        sessionStorage.setItem(KEY, TAB)
        await askEverything()
        expect(tabs()).toEqual(Array(6).fill(TAB))
    })

    it('are not mentioned if Talk does not know them, or has other values', async () => {
        await askEverything()
        sessionStorage.setItem(KEY, 'something else')
        await askEverything()
        expect(tabs()).toEqual(Array(12).fill(undefined))
    })
})

describe('captions of Talk', () => {
    let requests
    beforeEach(() => {
        requests = []
        vi.stubGlobal('fetch', vi.fn(async (url, { method, body }) => {
            requests.push(`${method} ${url}${body ? ` ${body}` : ''}`)
            return url.includes('broken') ? { ok: false, status: 400 } : { ok: true, status: 200 }
        }))
    })

    it('are switched on for this browser, in the wanted language', async () => {
        start()
        const call = openCall('abc')
        await call.setCaptionLanguage('de')
        await call.requestCaptions()
        expect(requests).toEqual([
            'POST /ocs/v2.php/apps/spreed/api/v1/live-transcription/abc/language {"languageId":"de"}',
            'POST /ocs/v2.php/apps/spreed/api/v1/live-transcription/abc',
        ])
    })

    it('are switched off again, unless the user reads them in Talk', async () => {
        start()
        const call = openCall('abc')
        await call.releaseCaptions()
        expect(requests).toEqual(['DELETE /ocs/v2.php/apps/spreed/api/v1/live-transcription/abc'])
        document.body.innerHTML = '<div id="call-container"><div class="transcript"></div></div>'
        await call.releaseCaptions()
        document.body.innerHTML = ''
        expect(requests).toHaveLength(1)
    })

    it('report a refusal', async () => {
        start()
        await expect(openCall('broken').requestCaptions()).rejects.toThrow('400')
    })

    it('tell when somebody used the caption button of Talk', () => {
        let observe
        vi.stubGlobal('PerformanceObserver', class {
            constructor(callback) { observe = entries => callback({ getEntries: () => entries }) }
            observe() {}
            disconnect() { observe = () => {} }
        })
        start()
        const used = vi.fn()
        const stop = openCall('abc').onCaptionButton(used)
        const url = 'https://cloud.example.org/ocs/v2.php/apps/spreed/api/v1/live-transcription/abc'
        observe([{ name: url, initiatorType: 'fetch' }]) // that was Scribe
        observe([{ name: `${url}/language`, initiatorType: 'xmlhttprequest' }])
        expect(used).not.toHaveBeenCalled()
        observe([{ name: url, initiatorType: 'xmlhttprequest' }])
        expect(used).toHaveBeenCalledOnce()
        stop()
        observe([{ name: url, initiatorType: 'xmlhttprequest' }])
        expect(used).toHaveBeenCalledOnce()
    })
})
