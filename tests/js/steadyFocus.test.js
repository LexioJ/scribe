import { afterEach, beforeEach, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { useSteadyFocus } from '../../src/composables/useSteadyFocus.js'

let app
let root
let order
const open = (isSteady) => {
    order = ref(['a', 'b', 'c', 'd'])
    root = document.body.appendChild(document.createElement('div'))
    app = createApp({
        setup() {
            const list = ref(null)
            if (isSteady) useSteadyFocus(list)
            return () => [h('ul', { ref: list }, order.value.map(key => h('li', { key }, h('textarea', { id: key }, 'some words')))), h('input', { id: 'chat' })]
        },
    })
    app.mount(root)
}
const field = (id) => document.getElementById(id)
beforeEach(() => open(true))
afterEach(() => {
    app.unmount()
    root.remove()
})

it('is needed: whatever is moved loses the focus', async () => {
    app.unmount()
    open(false)
    field('a').focus()
    order.value = ['b', 'c', 'd', 'a']
    await nextTick()
    expect(document.activeElement).toBe(document.body)
})

it('keeps the cursor where somebody is typing, and what is selected', async () => {
    const typing = field('a')
    typing.focus()
    typing.setSelectionRange(2, 5)
    for (const wanted of [['b', 'c', 'd', 'a'], ['a', 'd', 'c', 'b'], ['d', 'a']]) {
        order.value = wanted
        await nextTick()
        expect(document.activeElement).toBe(typing)
        expect([typing.selectionStart, typing.selectionEnd]).toEqual([2, 5])
    }
})

it('does not take the focus away from anything else', async () => {
    field('chat').focus()
    order.value = ['b', 'c', 'd', 'a']
    await nextTick()
    expect(document.activeElement).toBe(field('chat'))
    field('b').focus()
    order.value = ['c', 'd', 'a'] // that one is gone
    await nextTick()
    expect(document.activeElement).toBe(document.body)
    field('chat').focus()
    order.value = ['a', 'c']
    await nextTick()
    expect(document.activeElement).toBe(field('chat'))
})
