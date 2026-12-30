/**
 * Models that do not know whose task it is write something in front of it all the same: "N.N.:", "Person A:", "Eine Person:". People
 * accepted that together with the task, and then it stood in the minutes. A task may stand there without anybody.
 *
 * Only what cannot be a name. "Person 3" is a voice, and "Whoever is on shift", "Alle" or "Die Bahn" say who it is.
 */
const UNKNOWN = String.raw`(?:un(?:bekannt|benannt|genannt)|namenlos|nicht (?:näher |namentlich |weiter )?(?:genannt|benannt|bekannt|identifiziert)|ohne namen)(?:e[rnsm]?)?|unknown|unnamed|unidentified|unspecified|not (?:named|identified|mentioned|specified)`
const SOMEBODY = 'person|sprecher(?:in)?|redner(?:in)?|teilnehmer(?:in)?|speaker|participant'
/** Who that is, nobody knows. "Teilnehmer:", "Die Redner:" and "Sprecherin:" are all of them or an office, so only "person" may stand alone. */
const ONE = String.raw`(?:(?:irgend)?eine?|an?|some|one|another) (?:(?:andere|weitere|other) )?(?:${SOMEBODY})|(?:(?:die|the) )?(?:(?:andere|weitere|other) )?person`
/** "Eine andere Person", "Nicht genannter Sprecher", "Unidentified speaker", "Sprecher (unbekannt)", "Speaker 2" */
const NOBODY = String.raw`(?:n\. ?n\.?|n/a|[-–?]+|(?:irgend)?jemand|some(?:body|one)|(?:${UNKNOWN})|${ONE}|(?:(?:die|der|eine?|the|an?) )?(?:(?:${UNKNOWN}) (?:${SOMEBODY})|(?:${SOMEBODY}) \((?:${UNKNOWN})\))|(?:person|sprecher|sprecherin|speaker|teilnehmer|participant) [a-z]|(?:sprecher|sprecherin|speaker|teilnehmer|participant) \d+)`
const PLACEHOLDER = new RegExp(String.raw`^${NOBODY}(?:(?:, ?| ?/ ?| und | and | & )${NOBODY})*$`, 'iu')
/** "Die Person, die sich nach der Kaffeemaschine erkundigt hat:" says who has spoken, not who that is */
const SPOKE = 'gesagt|sagte|fragte|gefragt|erkundigte|erkundigt|gesprochen|sprach|spricht|erwähnte|erwähnt|vorschlug|vorgeschlagen|said|asked|spoke|speaking|mentioned|suggested'
const WHO_SPOKE = new RegExp(String.raw`^(?:die|eine|the|a) (?:person|sprecherin|speaker),? (?:die|who|that) (?:[^:]*[^\p{L}:])?(?:${SPOKE})(?!\p{L})`, 'iu')

/**
 * @param {string} line a task
 * @param {string[]} people of this conversation: somebody may have called a voice "Person A", or be called Anna Redner
 */
export function withoutNobody(line, people = []) {
    const [, head, task] = line.match(/^([^:]{1,120}):\s+(\S.*)$/su) ?? []
    if (!head || !(PLACEHOLDER.test(head.trim()) || WHO_SPOKE.test(head))) return line
    const wanted = head.trim().toLowerCase()
    const isSomebody = people.filter(Boolean).map(name => name.toLowerCase()).some(name => name === wanted || (!/^person \S+$/.test(name) && name.split(/\s+/).includes(wanted)))
    return isSomebody ? line : task[0].toUpperCase() + task.slice(1)
}

/**
 * "(01:39:45)", "[00:01:02 - 00:01:30]", also several of them: a place in the transcript. No time of day has seconds, and a deadline
 * has other words with it. No conversation has ten hours, so "(23:59:59)" is none.
 */
const TIME = String.raw`0\d:\d\d:\d\d`
const PLACES = String.raw`[([]${TIME}(?:\s*[-–,;]\s*${TIME})*[)\]]`
const PLACE = new RegExp(String.raw`(?:\s+[-–])?\s*${PLACES}(?:\s*[-–,;]?\s*${PLACES})*`, 'g')
export const withoutPlace = (line) => line.replace(PLACE, '').trim()
