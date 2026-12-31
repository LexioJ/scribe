/**
 * The bubble with the avatar that Nextcloud Text shows for a mention takes over another account, but keeps the name it had in
 * the beginning (MentionView.vue in 9.0.3: `username` in data()). The editor uses the same bubble again wherever one mention
 * takes the place of another: when a name is corrected, with undo, and when somebody else has changed it. In the document and
 * the file everything is right.
 *
 * So whatever has another name gets a bubble of its own. This belongs to the view, the document knows nothing about it.
 *
 * @param {object|null} editor of TipTap. It may be called again at any time.
 */
export function renewBubbles(editor) {
    const view = editor?.view
    const views = view?.props?.nodeViews
    const make = views?.mention
    if (!make || make.isRenewing) return
    const mention = (node, ...others) => {
        const own = make(node, ...others)
        try {
            const update = own?.update
            if (update) own.update = function (next, ...rest) {
                return next.attrs.label === node.attrs.label && update.call(this, next, ...rest)
            }
        } catch { /* Another Text may not allow it: rather an old name than a document that cannot be drawn */ }
        return own
    }
    mention.isRenewing = true
    // Draws the document anew, once: the bubbles that are there already are not ours
    view.setProps({ nodeViews: { ...views, mention } })
}
