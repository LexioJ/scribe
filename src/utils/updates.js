import axios from '@nextcloud/axios'

/**
 * What a page has to know when Scribe or Nextcloud is updated behind its back. Every page loads it first, see lateParts.js.
 *
 * Between the new files and the end of the update, Nextcloud answers every request with a web page and status 200. Without
 * this, a piece of sound would count as sent, and settings as saved. All our requests go through this one object.
 */
export const isUpdating = (err) => err?.response?.status === 503

const isPage = ({ data }) => typeof data === 'string' && /^\s*<(?:!doctype html|html)[\s>]/i.test(data)

axios.interceptors?.response.use((response) => {
    if (!isPage(response)) return response
    throw Object.assign(new Error('Nextcloud answers with a web page, it is probably being updated'), { config: response.config, response: { ...response, status: 503 } })
})

/**
 * Something in front of the server says that there is none behind it. For whoever has sent something that is as good as no
 * connection: nobody has refused it, it waits, and it is sent again. With the answer in it, a recording would not even begin.
 */
const NOBODY_BEHIND = [502, 504]
axios.interceptors?.response.use(undefined, (err) => {
    if (!NOBODY_BEHIND.includes(err?.response?.status)) throw err
    throw Object.assign(new Error(`Nobody behind the proxy (${err.response.status})`), { config: err.config, request: err.request ?? {}, code: 'ERR_NETWORK' })
})

let own = 0
/** Whether a part is being loaded whose place on the page says itself that it could not be loaded */
export const saysItself = () => own > 0
export async function loadWithOwnMessage(load) {
    own++
    try {
        return await load()
    } finally {
        own--
    }
}
