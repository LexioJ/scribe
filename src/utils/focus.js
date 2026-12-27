/** Something opens by itself. Talk puts the cursor into its chat, and somebody may be writing there. */
export function isWritingElsewhere() {
    const active = document.activeElement
    return Boolean(active?.matches('input, textarea, [contenteditable]') && !active.closest('.scribe-talk-tab'))
}
