/**
 * Whether the server may have done it although it has not said so: the answer got lost, something in front of it has given up
 * (502, 504, 520 to 524), or it has failed behind that (500). Not during an update (503), nor if there is no room (507).
 */
export const isUnclear = err => err?.code !== 'ERR_CANCELED' && (!err?.response || (err.response.status >= 500 && ![503, 507].includes(err.response.status)))

/** The session is over (401), too slow (408), too often (429), an update, or a proxy (520 to 530: Cloudflare). The same request may be right later. */
const NO_ANSWER = [401, 408, 429, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]
/** Whether nobody has answered at all, only something in front of the server, or the server without a word about the matter itself. A file nobody could look at is not somebody else's for that. */
export const isWithoutServer = err => ['ERR_NETWORK', 'ECONNABORTED', 'ERR_SIGNED_OUT'].includes(err?.code) || NO_ANSWER.includes(err?.response?.status)
