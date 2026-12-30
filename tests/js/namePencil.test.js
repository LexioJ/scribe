import { readFileSync } from 'fs'
import { parse } from 'vue/compiler-sfc'
import { describe, expect, it } from 'vitest'

/** The rule that draws the pencil, as a selector for a paragraph of the editor */
const { styles } = parse(readFileSync('src/App.vue', 'utf8')).descriptor
const [, selector] = styles[0].content.match(/:deep\((\.ProseMirror > p > [^\n]*)\)::after \{/)
const hasPencil = (html) => {
    document.body.innerHTML = `<div class="ProseMirror"><p>${html}</p></div>`
    return document.querySelector('.name').matches(selector)
}
const TIME = ' <em>(00:00:02 - 00:00:12)</em>'

describe('the pencil beside a name', () => {
    it.each([
        ['somebody without an account', `<strong class="name">Person 1</strong>${TIME}`],
        ['an account', `<span class="mention name">Emma</span>${TIME}`],
        ['an account, with the picture the editor puts in front of it (Text 9.0.3)', `<img class="ProseMirror-separator" alt=""><span class="mention name">Emma</span>${TIME}`],
    ])('is there for %s', (who, html) => expect(hasPencil(html)).toBe(true))
    it.each([
        ['in the middle of a sentence', `Ask <img class="ProseMirror-separator" alt=""><span class="mention name">Emma</span>${TIME}`.replace('Ask ', '<b>Ask</b> ')],
        ['without a time behind it', '<img class="ProseMirror-separator" alt=""><span class="mention name">Emma</span> is on holiday'],
    ])('is not there %s', (where, html) => expect(hasPencil(html)).toBe(false))
})
