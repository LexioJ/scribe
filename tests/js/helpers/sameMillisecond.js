/**
 * Vue ignores an event at a button that has appeared in the very same millisecond, if something around it has listened before
 * (`@click.capture`, see `_vts` in @vue/runtime-dom). Nobody can press that fast, but a test can, now and then: then it failed
 * for no reason. So here an event counts as a millisecond younger than whatever stands there already.
 */
const times = new WeakMap()
Object.defineProperty(Event.prototype, '_vts', {
    configurable: true,
    get() { return times.get(this) },
    set(time) { times.set(this, time + 1) },
})
