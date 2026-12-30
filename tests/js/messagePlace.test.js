import { readFileSync } from 'fs'
import { parse } from 'vue/compiler-sfc'
import { afterEach, beforeEach, expect, it } from 'vitest'

// The library puts the newest one first, and sets its place at the element
const message = (kind, top) => `<div class="toastify dialogs toast-${kind} on toastify-top" style="top: ${top}px"></div>`
const show = (page, ...messages) => { document.body.innerHTML = `${messages.join('')}<main>${page}</main>` }
const all = () => [...document.querySelectorAll('.toastify')].map(element => getComputedStyle(element))
const seen = () => [...document.querySelectorAll('.toastify')].filter(element => getComputedStyle(element).visibility !== 'hidden').map(element => element.className.match(/toast-(\w+)/)[1])
const RECORDING = '<header class="bar"><div class="bar__actions"><button>Pause</button><button>Finish</button></div></header>'

let sheet
beforeEach(() => {
    const { styles } = parse(readFileSync('src/App.vue', 'utf8')).descriptor
    sheet = document.head.appendChild(document.createElement('style'))
    sheet.textContent = styles.find(({ scoped }) => !scoped).content
})
afterEach(() => {
    sheet.remove()
    document.body.innerHTML = ''
})

it('during a recording, messages lie above "Pause" and "Finish", also if there are several', () => {
    show(RECORDING, message('undo', 15), message('success', 80), message('info', 145))
    for (const { top, marginTop } of all()) expect([top, parseFloat(marginTop)]).toEqual(['0px', 0])
    expect(seen()).toEqual(['undo'])
})

it('an error stays in sight, whatever comes after it', () => {
    show(RECORDING, message('success', 15), message('error', 80), message('error', 145))
    expect(seen()).toEqual(['error'])
})

it('without these buttons, all of them are where they were', () => {
    show('<header class="result"></header>', message('undo', 15), message('success', 80))
    expect(all().map(({ top }) => top)).toEqual(['15px', '80px'])
    expect(seen()).toEqual(['undo', 'success'])
})
