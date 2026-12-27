import { createApp } from 'vue'
import TalkTab from '../TalkTab.vue'
import { error } from '../utils/logger.js'
import { createTalkPage } from './talkPage.js'

/**
 * Add Scribe to the page of Talk, for one conversation.
 *
 * @param {object} options
 * @param {string} options.token
 * @param {object|null} options.first its transcripts as far as they are known, see findTranscripts()
 * @param {() => void} options.onEmpty Scribe has gone, because there was nothing left to show
 */
export function mountTalk({ token, first, onEmpty }) {
    const page = createTalkPage()
    page.sync()
    const app = createApp(TalkTab, {
        token,
        first,
        page,
        onEmpty() {
            remove()
            onEmpty()
        },
    })
    app.config.errorHandler = err => error('Scribe failed in Talk', err)
    const tab = app.mount(page.tab)
    let isRemoved = false

    function remove() {
        if (isRemoved) return
        isRemoved = true
        app.unmount()
        page.remove()
    }

    return {
        /** See TalkTab */
        enterCall: tab.enterCall,
        /** The user has gone on. Finish what is still running, out of sight. */
        async close() {
            page.hide()
            await tab.finish()
            remove()
        },
    }
}
