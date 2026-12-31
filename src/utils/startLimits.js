/**
 * How long the start of a recording waits for what, all in one place: several of them only make sense together. How they are used
 * stands in languagePack.js, lateStart.js and useTranscriptionEngine.js.
 */
const S = 1000
const MIN = 60 * S
const DAY = 24 * 60 * MIN

/** Whoever has pressed the button is still there, and so are those who have agreed. After that nothing begins by itself. */
export const SOON_MS = 20 * S

/** For the language pack, if something else can take over. In a browser that asks first nobody waits at all then. */
export const SHORT_WAIT_MS = 20 * S
/** Without anything else, for a browser that does not say whether it is loading at all, and is not known to ask */
export const LONG_WAIT_MS = 45 * S
/** … and for one that is loading, or asks somebody first. With 1 Mbit/s, the German one (110 MB) was not there after 19 minutes: a
 *  new Chrome loads other things beside it. English has 150 MB. People can cancel at any time. */
export const LOADING_WAIT_MS = 30 * MIN
/** Whether something else is there is asked of the server. Longer than this nobody waits for its answer before the page says what is going on … */
export const OTHER_MS = 2 * S
/** … and as long as it cannot say it, it is asked again */
export const ASK_AGAIN_MS = 5 * S
/** After so long the page says that the pack is still on its way, otherwise it looks as if it hung */
export const STILL_LOADING_MS = 10 * S
/** … and that this takes some minutes. Whoever is still waiting then has a browser that is really loading. */
export const LONG_LOADING_MS = LONG_WAIT_MS + S

/** Whatever people do, the browser goes on by itself. For so long the page looks whether the pack has come. */
export const FOLLOW_MS = 60 * MIN
export const LOOK_MS = 2 * S

/** A browser that has not answered is not asked again for so long, as long as there is something else. Firefox only answers when
 *  all of it is there, or when somebody has said no. */
export const FORGET_AFTER_MS = DAY
/** … and after a “no”. Not longer: a connection that breaks off may give the same answer. */
export const REFUSED_FOR_MS = 7 * DAY

/** For the message about the question of the browser: three sentences, while Firefox asks two questions */
export const QUESTION_TOLD_MS = 20 * S
