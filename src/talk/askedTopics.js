import { shallowRef } from 'vue'

/**
 * Topics of people who help with a call. Only the browser that writes the call knows when each sentence was said, so it alone writes
 * the headings. The others ask for one, as a part of the shared state (`topics`): { id, at, title }.
 *
 * As soon as somebody opens the form, its second is told without a title: from then on what is said begins a section, so that the
 * heading can stand there later. Whoever takes an entry out of the state has to write it. That counts once, so a topic is never
 * written by two browsers, and its title does not stay on the server.
 *
 * @param {object} options
 * @param {(apply: (state: object) => object|null) => Promise<object|null>} options.change of the state everybody has, see createSharedNotes()
 */
export function createAskedTopics({ change }) {
    /** What the state says: { id, at, title }, title null while somebody is typing */
    const asked = shallowRef([])

    const without = (state, id) => ({ ...state, topics: (state.topics ?? []).filter(other => other.id !== id) })

    return {
        asked,
        show(topics = []) {
            if (JSON.stringify(topics) !== JSON.stringify(asked.value)) asked.value = topics
        },
        /** @returns {Promise<object|null>} with the answer of the server */
        ask: (topic) => change(state => ({ ...without(state, topic.id), topics: [...without(state, topic.id).topics, topic] })),
        /** @returns {Promise<object|null>} the topic for whoever has taken it out, null if somebody was faster */
        async take(id) {
            const isIn = (state) => (state.topics ?? []).some(other => other.id === id)
            const before = await change(state => isIn(state) ? without(state, id) : null)
            return before?.topics?.find(other => other.id === id) ?? null
        },
    }
}
