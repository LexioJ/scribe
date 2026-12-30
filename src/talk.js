import './utils/lateParts.js'
import { offerScribe } from './talk/offerScribe.js'

offerScribe(async () => (await import('./talk/mountTalk.js')).mountTalk)
