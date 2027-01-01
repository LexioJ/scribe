import './utils/lateParts.js'
import { createApp } from 'vue'
import App from './App.vue'
import { useOwnManifest } from './utils/ownWindow.js'

useOwnManifest()
createApp(App).mount('#scribe-app')
