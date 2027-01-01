/**
 * Which account a name means. The AI only gets names and only answers with names, so this is found out afterwards, among those who
 * take part. A wrong picture is a wrong person: with two of the same name nobody guesses, and people are asked.
 */
import { personKey } from './transcriptDocument.js'

/**
 * @param {string} name
 * @param {Array<{name: string, user: {id: string}|null}>} people everybody who takes part, also without an account
 * @returns {{userId: string|null, choices: Array<{name: string, userId: string}>}} choices: several people have this name, and these
 *   have an account
 */
export function findAccount(name, people) {
    const own = [...new Map(people.filter(person => person.name === name).map(({ user }) => [personKey({ name, userId: user?.id ?? null }), { name, userId: user?.id ?? null }])).values()]
    if (own.length < 2) return { userId: own[0]?.userId ?? null, choices: [] }
    return { userId: null, choices: own.filter(({ userId }) => userId !== null) }
}

/** Only a task has a person. The same note, without a key that says nothing. */
export function withAccount({ userId: _, ...note }, userId) {
    return note.kind === 'task' && note.person && userId ? { ...note, userId } : note
}
