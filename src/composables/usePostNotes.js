import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { buildChatMessage } from '../utils/chatSummary.js'
import { error } from '../utils/logger.js'
import { fitLater, pairUp, similarity } from '../utils/notes.js'

const isSame = (a, b) => similarity(a, b) === 2

/**
 * What was accepted goes into the chat, one by one or all the rest as one message.
 *
 * @param {object} options
 * @param {ReturnType<import('./useCallSession.js').useCallSession>} options.session
 * @param {object} options.conversation the call, or the conversation after it, see talkCall.js
 * @param {() => Promise} options.prepare what has to be done before anything is posted
 * @param {() => Promise<boolean>} options.hasBot whether the Call Summary Bot listens right now
 */
export function usePostNotes({ session, conversation, prepare = async () => {}, hasBot = async () => false }) {
    /** Message by message: the notes it consists of, or null for all that are not in the chat by then */
    const queue = shallowRef([])
    const isPosting = computed(() => queue.value.length > 0)
    const hasPostFailed = ref(false)
    const { notes } = session
    let work = Promise.resolve() // never rejects
    let isOver = false
    onScopeDispose(() => { isOver = true })

    /** @param {string} known the account that stands in the document. Two people may have the same name. */
    function userIdOf(name, known) {
        if (known) return conversation.listPeople().some(({ user }) => user?.id === known) ? known : null
        const people = conversation.listPeople().filter(person => person.name === name)
        return people.length === 1 ? people[0].user?.id ?? null : null
    }

    /** Others may have corrected something since the end. Go on with what stands in the document now. */
    async function readAgain() {
        const before = notes.notes.value
        await session.reread()
        // All of them, otherwise a similar note takes the place of one that was deleted
        const versions = pairUp(before, notes.notes.value, fitLater)
        const latest = (note) => versions.find(([older]) => isSame(older, note))?.[1]
        queue.value = queue.value.map(list => list && list.map(latest).filter(Boolean))
    }

    async function send(list, isBotListening) {
        const claimed = await notes.claim(list)
        // Nothing if somebody else was faster, or if it was pressed twice
        if (!claimed.notes.length) return
        try {
            await conversation.sendMessage(buildChatMessage(claimed.notes, { hasBot: isBotListening, userIdOf }))
        } catch (err) {
            await claimed.giveBack()
            throw err
        }
    }

    async function workOff() {
        hasPostFailed.value = false
        try {
            await prepare()
            const isBotListening = await hasBot()
            if (session.state.value === 'done') await readAgain()
            // Whoever has left meanwhile is offered the rest again
            while (queue.value.length && !isOver) {
                const [next, ...later] = queue.value
                const list = next ?? notes.unsent.value
                queue.value = [list, ...later]
                await send(list, isBotListening)
                queue.value = queue.value.slice(1)
            }
        } catch (err) {
            // The rest does not go out either: if it worked, nobody would notice what is missing
            error('Could not post the notes', err)
            hasPostFailed.value = true
        } finally {
            queue.value = []
        }
    }

    /**
     * Nobody has to wait for the message before.
     *
     * @param {Array|null} list these notes, or all that are not in the chat yet
     */
    function post(list = null) {
        queue.value = [...queue.value, list]
        if (queue.value.length === 1) work = workOff()
        return work
    }

    return {
        isPosting,
        hasPostFailed,
        /** Whether this note is on its way into the chat */
        isUnderWay: (note) => queue.value.some(list => list ? list.some(other => isSame(other, note)) : notes.chatState(note) === null),
        post,
        /** Resolves when nothing is on its way into the chat any more */
        idle: () => work,
    }
}
