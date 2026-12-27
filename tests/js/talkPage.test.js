import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createTalkPage } from '../../src/talk/talkPage.js'

let sidebar
let page

/** Talk's page in a call: the tabs of the sidebar are the component NcAppSidebarTabs, deep in the tree */
function renderTalk() {
    document.body.innerHTML = `
        <div class="top-bar top-bar--in-call"><div class="top-bar__controls"><div class="call-time"></div></div></div>
        <aside id="app-sidebar-vue"><div class="tabs"><div role="tablist"></div><div class="app-sidebar-tabs__content"><div id="tab-chat"></div></div></div></aside>`
    const element = document.querySelector('.tabs')
    sidebar = {
        $el: element,
        tabs: [{ id: 'chat', name: 'Chat', order: 1 }],
        activeTab: 'chat',
        registerTab(tab) { this.tabs.push(tab); this.tabs.sort((a, b) => a.order - b.order) },
        unregisterTab(id) { this.tabs = this.tabs.filter(tab => tab.id !== id) },
        setActive(id) {
            this.activeTab = id
            element.firstChild.setAttribute('aria-selected', id)
        },
    }
    const component = (name, subTree, proxy) => ({ component: { type: { name }, subTree, proxy } })
    window.OCA = { Talk: { instance: { $: { subTree: { children: ['text', null, component('CallView', { children: [] }),
        { ssContent: component('NcAppSidebar', { children: [component('NcAppSidebarTabs', {}, sidebar)] }) }] } } } } }
}

beforeEach(() => {
    renderTalk()
    page = createTalkPage()
})
afterEach(() => {
    page.remove()
    delete window.OCA
    document.body.innerHTML = ''
})
const content = () => document.querySelector('.app-sidebar-tabs__content')

describe('Scribe on the page of Talk', () => {
    it('has a tab next to the chat and a place in the bar above the call', () => {
        page.sync()
        expect(sidebar.tabs.map(({ id }) => id)).toEqual(['chat', 'scribe'])
        expect(page.tab.parentElement).toBe(content())
        expect(page.hasTab()).toBe(true)
        expect(page.tab.hidden).toBe(true)
        expect(document.querySelector('.top-bar__controls').firstChild).toBe(page.bar)
    })

    it('leads from the tab to the buttons of the call, a long way without a mouse', () => {
        document.body.insertAdjacentHTML('beforeend', '<div class="bottom-bar"><button>Mute</button><div class="leave-call"><button id="leave">Leave call</button></div></div>')
        page.focusCall()
        expect(document.activeElement.id).toBe('leave')
        // Other versions of Talk may look different
        document.querySelector('.bottom-bar').remove()
        expect(() => page.focusCall()).not.toThrow()
    })

    it('shows the tab when it is selected, at once', async () => {
        page.sync()
        sidebar.setActive('scribe')
        await new Promise(resolve => setTimeout(resolve))
        expect(page.tab.hidden).toBe(false)
        sidebar.setActive('chat')
        await new Promise(resolve => setTimeout(resolve))
        expect(page.tab.hidden).toBe(true)
    })

    it('is labelled for screen readers and can be focused', () => {
        expect(page.tab.id).toBe('tab-scribe')
        expect(page.tab.getAttribute('role')).toBe('tabpanel')
        expect(page.tab.getAttribute('aria-labelledby')).toBe('tab-button-scribe')
        expect(page.tab.tabIndex).toBe(0)
    })

    it('comes back when Talk builds its sidebar anew, with the same content', () => {
        page.sync()
        page.tab.append('transcript')
        renderTalk()
        page.sync()
        expect(sidebar.tabs.map(({ id }) => id)).toEqual(['chat', 'scribe'])
        expect(page.tab.parentElement).toBe(content())
        expect(page.tab.textContent).toBe('transcript')
    })

    it('keeps its content in the document while there is no sidebar', () => {
        page.sync()
        document.querySelector('aside').remove()
        document.querySelector('.top-bar').remove()
        window.OCA.Talk.instance.$.subTree = {}
        page.sync()
        expect(page.tab.isConnected).toBe(true)
        expect(page.bar.isConnected).toBe(true)
        expect(page.isTabVisible()).toBe(false)
        expect(page.hasTab()).toBe(false)
    })

    it('opens the tab, also if the sidebar is closed', () => {
        page.sync()
        const toggle = Object.assign(document.createElement('button'), { className: 'app-sidebar__toggle' })
        let isOpened = false
        toggle.addEventListener('click', () => { isOpened = true; toggle.remove() })
        document.body.append(toggle)
        page.openTab()
        expect(isOpened).toBe(true)
        expect(sidebar.activeTab).toBe('scribe')
        expect(page.tab.hidden).toBe(false)
        expect(document.activeElement).toBe(page.tab)
    })

    it('comes back if Talk shows another tab by itself, but not if somebody has chosen that one', () => {
        page.returnToTab() // too early
        page.sync()
        sidebar.setActive('scribe')
        // After a call between two people
        sidebar.registerTab({ id: 'shared-items', name: 'Shared items', order: 6 })
        sidebar.setActive('shared-items')
        page.returnToTab()
        expect(sidebar.activeTab).toBe('scribe')
        expect(page.tab.hidden).toBe(false)
        // A click leaves the focus on the button
        const button = (id) => sidebar.$el.firstChild.appendChild(Object.assign(document.createElement('button'), { id: `tab-button-${id}` }))
        button('shared-items').focus()
        sidebar.setActive('shared-items')
        page.returnToTab()
        expect(sidebar.activeTab).toBe('shared-items')
        // The focus may still be where somebody has opened Scribe
        button('scribe').focus()
        page.returnToTab()
        expect(sidebar.activeTab).toBe('scribe')
    })

    it('can go out of sight and finish something there', () => {
        page.sync()
        sidebar.setActive('scribe')
        page.tab.append('transcript')
        page.hide()
        page.sync()
        expect(sidebar.tabs.map(({ id }) => id)).toEqual(['chat'])
        expect(sidebar.activeTab).toBe('chat')
        expect(content().contains(page.tab)).toBe(false)
        expect(page.tab.isConnected).toBe(true)
        expect(page.isTabVisible()).toBe(false)
        page.remove()
        expect(document.querySelector('.scribe-talk-tab, .scribe-talk-bar')).toBeNull()
    })

    it('leaves nothing behind', () => {
        page.sync()
        sidebar.setActive('scribe')
        page.remove()
        expect(sidebar.tabs.map(({ id }) => id)).toEqual(['chat'])
        expect(sidebar.activeTab).toBe('chat')
        expect(document.querySelector('.scribe-talk-tab, .scribe-talk-bar')).toBeNull()
        page.sync()
        expect(sidebar.tabs).toHaveLength(1)
    })
})
