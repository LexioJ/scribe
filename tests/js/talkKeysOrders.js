/**
 * A keyboard, a person and Talk, for talkKeys.test.js and for a look without vitest. Talk (25.0.10) switches the microphone with M, and
 * with the space bar when it goes down and once more when it is let go, through the real useHotKey() of @nextcloud/vue.
 *
 * Beside it stands what Talk would have heard on a page without Scribe, where our forms, buttons and dialogs are nothing special.
 */
export function createDesk({ createTalkKeys, useHotKey, openOwnDialog }) {
    const LETTERS = { decision: 'd', task: 't', question: 'o', point: 'n', topic: 'p' }
    const isMac = /mac|ipad|iphone|darwin/i.test(navigator.userAgent)
    let mic, now, tab, keys, isAway, held, meta, isRunning, closeOwn
    let log = []
    let presses = []
    const $ = selector => document.querySelector(selector)
    /** { key, with: [], without: [], isOurs } */
    const current = key => presses.findLast(press => press.key === key)
    let letting = null // the key that is let go right now
    const typed = new WeakSet() // all others are told by our script
    function hear(event, key, what) {
        mic = !mic
        log.push(what)
        // What is told later belongs to the last press that lacks it
        const lacksIt = (test) => presses.findLast(press => press.key === key && test(press.with.join(), press.without))
        const open = !typed.has(event) && letting !== key && what === 'up' && (lacksIt((real, without) => real === 'down' && without.includes('up'))
            ?? lacksIt((real, without) => real === '' && without.join() === 'up')
            ?? lacksIt(real => real === 'down'))
        ;(open || current(key))?.with.push(what)
    }
    useHotKey('m', event => hear(event, 'm', 'm'))
    useHotKey(' ', event => hear(event, ' ', event.type === 'keydown' ? 'down' : 'up'), { push: true })
    const codeOf = key => key === ' ' ? 'Space' : /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key
    function send(type, key, more = {}) {
        const event = new window.KeyboardEvent(type, { key, code: codeOf(key), metaKey: meta, bubbles: true, cancelable: true, ...more })
        Object.defineProperty(event, 'timeStamp', { value: now })
        const target = document.activeElement ?? document.body
        const press = current(key)
        if (press && !more.repeat) {
            const isOut = target.id === 'chat' || $('.modal-mask.talk') || (isMac && meta)
            if (!isOut && key === ' ') press.without.push(type === 'keydown' ? 'down' : 'up')
            if (!isOut && key === 'm' && type === 'keydown') press.without.push('m')
        }
        typed.add(event)
        letting = type === 'keyup' ? key : null
        target.dispatchEvent(event)
        letting = null
        return !event.defaultPrevented
    }
    const desk = {
        reset({ runs = true } = {}) {
            keys?.stop()
            closeOwn?.()
            closeOwn = null
            log = []
            document.body.innerHTML = '<textarea id="chat"></textarea><button id="hand">Hand</button><div id="bar"><button id="above">Scribe</button></div><section id="tab" tabindex="0"><button id="kind">Task</button></section>'
            tab = $('#tab')
            presses = []
            for (const key of [' ', 'm', 't', 'p', 'x', 'Meta']) document.body.dispatchEvent(new window.KeyboardEvent('keyup', { key, code: codeOf(key), bubbles: true }))
            keys = createTalkKeys(tab, $('#bar'))
            isRunning = runs
            keys.listen({ letters: LETTERS, canWrite: () => isRunning, write: () => desk.open() })
            ;[mic, now, isAway, held, log, meta] = [false, (now ?? 1000) + 60_000, false, new Set(), [], false]
        },
        run(is) { isRunning = is },
        wait(ms) { now += ms },
        down(key) {
            if (held.has(key)) return
            held.add(key)
            if (key === 'Meta') meta = true
            const target = document.activeElement
            presses.push({ key, with: [], without: [], isOurs: tab.contains(target) && target !== tab || $('#bar').contains(target) || closeOwn !== null, isActive: isRunning })
            if (!isAway) send('keydown', key)
        },
        repeat(key) { if (held.has(key) && !isAway) send('keydown', key, { repeat: true }) },
        up(key) {
            if (!held.delete(key)) return
            if (key === 'Meta') meta = false
            if (closeOwn) current(key).isOverOurs = true
            // A Mac says nothing about other keys as long as ⌘ is held
            if (!isAway && !(meta && key !== 'Meta')) send('keyup', key)
        },
        press(key, ms = 60) { desk.down(key); now += ms; desk.up(key) },
        focus(selector) {
            // A dialog keeps the cursor
            if (closeOwn && selector !== '#ok') return
            $(selector)?.focus()
        },
        blurField() { if (!closeOwn) document.activeElement?.blur() },
        /** A form of Scribe, with the cursor in it */
        open() {
            if (!$('form')) tab.insertAdjacentHTML('beforeend', '<form><textarea></textarea><button id="save">Save</button></form>')
            desk.focus('form textarea')
        },
        /** … goes, however that has come about */
        close(next = '#kind') {
            $('form')?.remove()
            if (next) desk.focus(next)
        },
        /** @param {'talk'|'ours'|null} whose */
        dialog(whose) {
            $('.modal-mask')?.remove()
            closeOwn?.()
            closeOwn = whose === 'ours' ? openOwnDialog() : null
            if (whose) document.body.insertAdjacentHTML('beforeend', `<div class="modal-mask ${whose}" role="dialog"><button id="ok">OK</button></div>`)
            if (whose === 'ours') desk.focus('#ok')
            // Something always happens on a page: the next focus tells Talk what it could not hear
            document.body.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }))
        },
        away(is) {
            if (is === isAway) return
            isAway = is
            window.dispatchEvent(new window.FocusEvent(is ? 'blur' : 'focus'))
        },
        /** What Talk has heard since the last time */
        heard() { return log.splice(0) },
        get mic() { return mic },
        /** … and how it would be without Scribe */
        get micWithout() { return presses.reduce((sum, press) => sum + press.without.length, 0) % 2 === 1 },
        get presses() { return presses },
        get held() { return held },
        stop() { keys?.stop() },
    }
    return desk
}

/** Small and good enough, and the same everywhere */
export function createDice(seed) {
    let state = seed * 2654435761 % 4294967296
    return (count) => {
        state = (state * 1664525 + 1013904223) % 4294967296
        return Math.floor(state / 4294967296 * count)
    }
}

const PLACES = ['#chat', '#hand', '#hand', '#above', '#tab', '#tab', '#kind', 'form textarea', '#save', '#ok']
const FORBIDDEN = /^(form opens|focus (#above|#kind|form textarea|#save)|down [tp]|dialog of Scribe)/
/**
 * Everything in any order. Then each press of a key is compared with a page without Scribe. Talk has heard the same of it, or
 * nothing at all, and that only if it was ours: pressed in or on something of ours, one of our letters, or typed on after a form.
 *
 * @param {boolean} [options.isTouched] false: nothing of Scribe is used. Then there must be no difference at all.
 * @returns {string|null} what went wrong, with all steps
 */
export function tryAnyOrder(desk, seed, { length = 40, isTouched = true } = {}) {
    const dice = createDice(seed)
    const steps = []
    const any = list => list[dice(list.length)]
    desk.reset({ runs: !isTouched || dice(4) > 0 })
    const down = () => { const key = any([' ', ' ', ' ', ' ', ' ', ' ', 'm', 'm', 'm', 't', 't', 'p', 'x', 'Meta']); return [`down ${key}`, () => desk.down(key)] }
    const up = () => { const key = any([...desk.held, ' ']); return [`up ${key}`, () => desk.up(key)] }
    const acts = [
        down, down, up, up,
        () => { const key = any([...desk.held, ' ']); return [`repeat ${key}`, () => desk.repeat(key)] },
        () => { const place = any(PLACES); return [`focus ${place}`, () => desk.focus(place)] },
        () => ['focus nowhere', () => desk.blurField()],
        () => ['form opens', () => desk.open()],
        () => { const next = any(['#kind', '#tab', '']); return [`form closes ${next}`, () => desk.close(isTouched ? next : '')] },
        () => { const is = dice(5) === 0; return [is ? 'window loses the focus' : 'window has the focus', () => desk.away(is)] },
        () => { const whose = any(['talk', 'ours', null, null, null, null, null]); return [whose ? `dialog of ${whose === 'ours' ? 'Scribe' : 'Talk'}` : 'no dialog', () => desk.dialog(whose)] },
        () => { const is = dice(5) > 0; return [is ? 'transcript runs' : 'transcript ends', () => desk.run(is)] },
        () => { const ms = any([20, 100, 350, 600, 1700]); return [`${ms} ms`, () => desk.wait(ms)] },
    ]
    for (let i = 0; i < length; i++) {
        const [name, act] = any(acts)()
        if (!isTouched && FORBIDDEN.test(name)) continue
        steps.push(name)
        act()
    }
    for (const act of [() => desk.away(false), () => desk.dialog(null), () => desk.up('Meta'), ...[...desk.held].map(key => () => desk.up(key)), () => desk.dialog(null)]) act()
    const count = tryAnyOrder.count ??= { presses: 0, heard: 0, ours: 0, talksOwnFaults: 0 }
    for (const press of desk.presses.filter(({ key }) => [' ', 'm'].includes(key))) {
        const [real, without] = [press.with.join(), press.without.join()]
        count.presses++
        if (real) count.heard++
        if (real === without) {
            if (['down', 'up'].includes(real)) count.talksOwnFaults++
            continue
        }
        // Typed in the chat, and let go behind a dialog of ours: that spares Talk half a key, which would switch the microphone
        if (real === '' && without === 'up' && press.isOverOurs) {
            count.ours++
            continue
        }
        const wasTyping = steps.some(step => /form opens|form textarea|down [tp]|#save/.test(step))
        if (real === '' && (press.isOurs || wasTyping)) {
            count.ours++
            continue
        }
        return `“${press.key}”: Talk has heard [${real}], without Scribe [${without}]: ${steps.join(', ')}`
    }
    return null
}
