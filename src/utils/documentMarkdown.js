import { escapeMarkdown } from './transcriptText.js'

/**
 * The open document as Markdown, with all that people have changed in it. For the copy in the browser: Text writes the file
 * itself, but only with a connection. What Scribe does not know becomes plain text, so that at least no word is missing.
 *
 * @param {object} doc of ProseMirror
 */
export function writeDocument(doc) {
    return writeBlocks(doc).join('\n\n')
}

const MARKS = { strong: '**', bold: '**', em: '*', italic: '*', strike: '~~' }

function writeInline(node) {
    let text = ''
    node.forEach((child) => {
        const kind = child.type.name
        if (child.isText) text += writeText(child)
        else if (kind === 'mention') text += `@[${escapeMarkdown(child.attrs.label ?? '')}](mention://user/${encodeURIComponent(child.attrs.id)})`
        else if (kind === 'hardBreak') text += '  \n'
        else text += escapeMarkdown(child.textContent)
    })
    return text
}
/** Marks only count beside a letter: "** Anna**" is no name in bold */
function writeText({ text, marks = [] }) {
    const signs = marks.map(({ type }) => MARKS[type?.name ?? type]).filter(Boolean)
    const [, before, inner, after] = text.match(/^(\s*)(.*?)(\s*)$/s)
    return inner ? `${before}${signs.join('')}${escapeMarkdown(inner)}${signs.toReversed().join('')}${after}` : text
}

const indent = (text, by) => text.split('\n').map((line, i) => i && line ? by + line : line).join('\n')
function writeList(list, signOf) {
    const items = []
    list.forEach((item) => {
        const sign = signOf(item, items.length)
        items.push(sign + indent(writeBlocks(item).join('\n\n'), ' '.repeat(sign.startsWith('- ') ? 2 : sign.length)))
    })
    return items.join('\n')
}

function writeBlocks(parent) {
    const blocks = []
    parent.forEach((node) => {
        const kind = node.type.name
        if (kind === 'heading') blocks.push(`${'#'.repeat(node.attrs.level)} ${writeInline(node)}`)
        else if (kind === 'horizontalRule') blocks.push('---')
        else if (kind === 'taskList') blocks.push(writeList(node, item => `- [${item.attrs.checked ? 'x' : ' '}] `))
        else if (kind === 'bulletList') blocks.push(writeList(node, item => typeof item.attrs?.checked === 'boolean' ? `- [${item.attrs.checked ? 'x' : ' '}] ` : '- '))
        else if (kind === 'orderedList') blocks.push(writeList(node, (item, i) => `${(node.attrs?.start ?? 1) + i}. `))
        else if (kind === 'blockquote') blocks.push(writeBlocks(node).join('\n\n').replace(/^/gm, '> '))
        else if (node.isTextblock) { if (node.content.size) blocks.push(writeInline(node)) } else if (node.childCount) blocks.push(...writeBlocks(node))
        else if (node.textContent) blocks.push(escapeMarkdown(node.textContent))
    })
    return blocks
}
