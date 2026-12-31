import { createTalkKeys } from './talkKeys.js'

/**
 * Where Scribe appears on the page of Talk: a tab in the right sidebar and a
 * place in the bar above the call.
 *
 * The tab is registered with the function Talk's own tabs use, so Talk draws the
 * button and the arrow keys work. That function is not promised to other apps;
 * checked with Talk 25, and unchanged in the development version of 26.
 */
const TAB = 'scribe'

/** Search the tree of a Vue 3 app for a component */
function findComponent(vnode, name) {
    if (!vnode || typeof vnode !== 'object') return null
    if (vnode.component) {
        return vnode.component.type.name === name ? vnode.component : findComponent(vnode.component.subTree, name)
    }
    for (const child of Array.isArray(vnode.children) ? vnode.children : []) {
        const found = findComponent(child, name)
        if (found) return found
    }
    return findComponent(vnode.ssContent, name) // inside <Suspense>
}

export function createTalkPage() {
    // The editor must stay in the document while Talk has no sidebar
    const parking = Object.assign(document.createElement('div'), { hidden: true })
    const tab = Object.assign(document.createElement('section'), { id: `tab-${TAB}`, className: 'scribe-talk-tab', tabIndex: 0, hidden: true })
    tab.setAttribute('role', 'tabpanel')
    tab.setAttribute('aria-labelledby', `tab-button-${TAB}`)
    const bar = Object.assign(document.createElement('div'), { className: 'scribe-talk-bar' })
    parking.append(tab, bar)
    document.body.append(parking)

    const keys = createTalkKeys(tab, bar)
    let tabs = null
    let isHidden = false
    const observer = new MutationObserver(sync)

    const isRegistered = () => tabs?.$el?.isConnected && tabs.tabs.some(({ id }) => id === TAB)

    function register() {
        observer.disconnect()
        tabs = findComponent(window.OCA?.Talk?.instance?.$?.subTree, 'NcAppSidebarTabs')?.proxy ?? null
        if (!tabs) return
        // Talk takes the icon from the class if there is nothing to render
        if (!isRegistered()) tabs.registerTab({ id: TAB, name: 'Scribe', order: 1.5, icon: 'scribe-talk-icon', renderIcon: () => undefined })
        observer.observe(tabs.$el, { attributes: true, attributeFilter: ['aria-selected'], subtree: true })
    }

    /** Put everything in its place again; Talk rebuilds its page now and then */
    function sync() {
        if (isHidden) return
        const controls = document.querySelector('.top-bar--in-call .top-bar__controls') ?? parking
        if (bar.parentElement !== controls) controls.prepend(bar)
        if (!isRegistered()) register()
        const content = tabs?.$el.querySelector('.app-sidebar-tabs__content') ?? parking
        if (tab.parentElement !== content) content.append(tab)
        tab.hidden = tabs?.activeTab !== TAB
    }

    function openTab() {
        // Only there while the sidebar is closed
        document.querySelector('.app-sidebar__toggle')?.click()
        sync()
        tabs?.setActive(TAB)
        sync()
        tab.focus()
    }

    /** Talk shows another tab by itself now and then. Not if somebody has chosen it: a click leaves the focus on its button. */
    function returnToTab() {
        if (!isRegistered() || document.activeElement?.id === `tab-button-${tabs.activeTab}`) return
        tabs.setActive(TAB)
        sync()
    }

    /** The buttons for the microphone and for leaving the call. From the tab it is a long way there without a mouse. */
    function focusCall() {
        document.querySelector('.leave-call button, button.leave-call')?.focus()
    }

    /** Out of sight, but still in the document: something may have to be finished */
    function hide() {
        isHidden = true
        parking.append(tab, bar)
        observer.disconnect()
        if (isRegistered()) {
            if (tabs.activeTab === TAB) tabs.setActive(tabs.tabs.find(({ id }) => id !== TAB)?.id ?? '')
            tabs.unregisterTab(TAB)
        }
    }

    function remove() {
        hide()
        keys.stop()
        parking.remove()
    }

    return {
        tab,
        bar,
        keys,
        sync,
        openTab,
        returnToTab,
        focusCall,
        hasTab: () => Boolean(isRegistered()),
        isTabVisible: () => !tab.hidden && tab.offsetWidth > 0,
        hide,
        remove,
    }
}
