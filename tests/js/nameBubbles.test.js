import { describe, expect, it, vi } from 'vitest'
import { renewBubbles } from '../../src/utils/nameBubbles.js'

const mention = (id, label) => ({ type: 'mention', attrs: { id, label } })

/** As in Text: the account follows, the name does not */
class Bubble {
    constructor(node) { Object.assign(this, { node, name: node.attrs.label }) }
    update(node) {
        if (node.type !== this.node.type) return false
        this.node = node
        return true
    }
}

/** As ProseMirror: the same bubble again if it agrees, and everything anew if somebody else makes them */
function open(make = node => new Bubble(node), shown = mention('test2', 'Test Account 2')) {
    const image = () => null
    const view = {
        props: { nodeViews: { mention: make, image } },
        setProps: vi.fn((props) => { Object.assign(view.props, props); view.bubble = view.props.nodeViews.mention(shown) }),
        show(node) {
            shown = node
            if (!view.bubble.update?.(node, [], null)) view.bubble = view.props.nodeViews.mention(node)
        },
        bubble: make(shown),
        image,
    }
    return view
}

describe('the bubble of a mention', () => {
    it('has the name of the person it shows, also after undo', () => {
        const view = open()
        renewBubbles({ view })
        for (const [id, label] of [['nextadmin', 'nextadmin'], ['test2', 'Test Account 2'], ['nextadmin', 'nextadmin']]) {
            view.show(mention(id, label))
            expect([view.bubble.name, view.bubble.node.attrs.id]).toEqual([label, id])
        }
    })

    it('stays the same one as long as the name does', () => {
        const view = open()
        renewBubbles({ view })
        const { bubble } = view
        view.show(mention('other', 'Test Account 2'))
        expect(view.bubble).toBe(bubble)
        expect(bubble.node.attrs.id).toBe('other')
    })

    it('is taken over once, and all others stay as they are', () => {
        const view = open()
        renewBubbles({ view })
        renewBubbles({ view })
        expect(view.setProps).toHaveBeenCalledTimes(1)
        expect(view.props.nodeViews.image).toBe(view.image)
    })

    it('is that of Text, unchanged, if its update cannot be replaced', () => {
        const fixed = Object.freeze({ name: 'Test Account 2', update: () => true })
        const view = open(() => fixed)
        renewBubbles({ view })
        expect(view.bubble).toBe(fixed)
        view.show(mention('nextadmin', 'nextadmin'))
        expect(view.bubble).toBe(fixed)
    })

    it('does nothing where Text has none, or another kind', () => {
        renewBubbles(null)
        renewBubbles({})
        renewBubbles({ view: { props: {} } })
        const view = open(() => ({}))
        renewBubbles({ view })
        view.show(mention('nextadmin', 'nextadmin'))
        expect(view.bubble).toEqual({})
    })
})
