import { readFileSync } from 'fs'
import { parse } from 'vue/compiler-sfc'
import { expect, it } from 'vitest'

/** How many classes and the like a selector has. What stands in :is() counts as one. */
const strength = selector => (selector.replace(/:is\([^)]*\)/g, ':one').match(/[.:][\w-]+/g) ?? []).length
/** Of Nextcloud 35: button:not(.button-vue, [class^="vs__"]):not(:disabled, .primary):not(.app-navigation-entry-button):active */
const NEXTCLOUD = 4

it.each(['card', 'card--main'])('a pressed card keeps its color (%s): the rule is stronger than the one of Nextcloud, which turns it white', (name) => {
    const { styles } = parse(readFileSync('src/components/StartView.vue', 'utf8')).descriptor
    const selector = styles[0].content.match(new RegExp(`^(.*\\.${name}:is\\(:hover, :focus, :active\\)) \\{`, 'm'))[1]
    // Vue adds one more for the component
    expect(strength(selector) + 1).toBeGreaterThan(NEXTCLOUD)
})
