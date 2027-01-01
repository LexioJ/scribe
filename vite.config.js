/**
 * SPDX-FileCopyrightText: 2025 Scribe Contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { createAppConfig } from '@nextcloud/vite-config'
import { copyFileSync, writeFileSync } from 'fs'
import { resolve } from 'path'

// Whisper and the better recognition must not load their programs from a CDN, so they come with the app
const PROGRAMS = [
	['node_modules/@huggingface/transformers/dist', ['ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm']],
	['node_modules/transformers-4/node_modules/onnxruntime-web/dist', ['ort-wasm-simd-threaded.jspi.mjs', 'ort-wasm-simd-threaded.jspi.wasm']],
]

// The better recognition takes the program that lets the browser wait (JSPI): 18 MB instead of 29, and the same text
const smallerProgramPlugin = {
	name: 'smaller-program',
	enforce: 'pre',
	resolveId(id, importer) {
		return id === 'onnxruntime-web/webgpu' && importer?.includes('node_modules/transformers-4/')
			? resolve('node_modules/transformers-4/node_modules/onnxruntime-web/dist/ort.jspi.bundle.min.mjs')
			: null
	},
}
const onnxRuntimePlugin = {
	name: 'onnx-runtime',
	writeBundle() {
		for (const [folder, file] of PROGRAMS.flatMap(([folder, files]) => files.map(file => [folder, file]))) {
			copyFileSync(resolve(folder, file), resolve('js', file))
			writeFileSync(resolve('js', `${file}.license`), 'SPDX-License-Identifier: MIT\nSPDX-FileCopyrightText: Microsoft Corporation (ONNX Runtime)\n')
		}
	},
}

// Not part of a script: it has to be there before the page is shown for the first time
const windowStylePlugin = {
	name: 'window-style',
	writeBundle() {
		copyFileSync(resolve('src/window.css'), resolve('css/scribe-window.css'))
	},
}
// As they are: a service worker is a single file, and the less is in it the better
const offlineWorkerPlugin = {
	name: 'offline-worker',
	writeBundle() {
		copyFileSync(resolve('src/offlineWorker.js'), resolve('js/scribe-offline.js'))
		copyFileSync(resolve('src/offlineWorkerOff.js'), resolve('js/scribe-offline-off.js'))
		copyFileSync(resolve('src/offlineWorkerGone.js'), resolve('js/scribe-offline-gone.js'))
		copyFileSync(resolve('src/offlineKey.js'), resolve('js/scribe-offline-key.js'))
	},
}

const fsEmptyShimPlugin = {
	name: 'fs-empty-shim',
	enforce: 'pre',
	resolveId(id) {
		if (id === 'node-stdlib-browser/esm/mock/empty' || id === 'node-stdlib-browser/esm/mock/empty.js') {
			return id
		}
		if (id.endsWith('/node-stdlib-browser/esm/mock/empty.js')) {
			return id
		}
		return null
	},
	load(id) {
		if (id === 'node-stdlib-browser/esm/mock/empty' || id === 'node-stdlib-browser/esm/mock/empty.js') {
			return 'export default {}'
		}
		if (id.endsWith('/node-stdlib-browser/esm/mock/empty.js')) {
			return 'export default {}'
		}
		return null
	},
}

export default createAppConfig(
	{
		main: resolve('src/main.js'),
		adminSettings: resolve('src/admin-settings.js'),
		personalSettings: resolve('src/personal-settings.js'),
		talk: resolve('src/talk.js'),
		'talk-first': resolve('src/talk/firstKeys.js'),
		'transcription.worker': resolve('src/workers/transcription.worker.js'),
		'better.worker': resolve('src/workers/better.worker.js'),
	},
	{
		config: {
			plugins: [fsEmptyShimPlugin, smallerProgramPlugin, onnxRuntimePlugin, windowStylePlugin, offlineWorkerPlugin],
			resolve: {
				alias: [
					// Alias fs to our shim to prevent Object.keys(null) error
					// Transformers.js calls isEmpty(fs) which uses Object.keys()
					// node-stdlib-browser returns null, causing TypeError
					{ find: /^fs$/, replacement: resolve('src/shims/fs.js') },
					{ find: /^node:fs$/, replacement: resolve('src/shims/fs.js') },
					{ find: /node-stdlib-browser\/esm\/mock\/empty(\.js)?$/, replacement: resolve('src/shims/fs.js') },
				],
			},
			build: {
				sourcemap: true,
				modulePreload: {
					// The addresses are built with window.OC, which a worker does not have
					resolveDependencies: (url, dependencies, { hostId }) => hostId.includes('worker') ? [] : dependencies,
				},
				rollupOptions: {
					output: {
						// Output chunks to js/ directory for proper resolution
						chunkFileNames: (chunkInfo) => {
							// Workers should have fixed names for Nextcloud asset loading
							if (chunkInfo.name.includes('transcription.worker')) {
								return 'js/transcription.worker.js'
							}
							// All other chunks go to js/ with hash
							// This ensures vendor chunks are in js/ directory
							return 'js/[name]-[hash].js'
						},
						// Configure manual chunks to control what gets split
						manualChunks: (id) => {
							// Small helpers used everywhere. Otherwise they end up in the chunk
							// of Transformers.js, and every page loads 900 KB for them.
							if (id.includes('vite-plugin-node-polyfills/shims') || id.includes('commonjsHelpers')) {
								return 'shims'
							}
							// The newer one, for the better recognition. Nobody else may load it.
							if (id.includes('node_modules/transformers-4')) {
								return 'transformers-4'
							}
							// Transformers.js always goes to its own chunk
							if (id.includes('@xenova/transformers') || id.includes('@huggingface/transformers')) {
								return 'transformers'
							}
							// Don't create any other shared chunks - keep everything in entry points
							// This prevents the vendor chunk issue
							return undefined
						},
					},
				},
			},
			// Optimize dependencies to handle transformers.js properly
			optimizeDeps: {
				include: ['@nextcloud/vue', '@huggingface/transformers'],
			},
			// Configure worker bundling
			worker: {
				format: 'es',
				plugins: [],
				rollupOptions: {
					output: {
						// Fixed names for workers (no hash)
						// Note: Nextcloud's Vite config adds 'scribe-' prefix automatically
						entryFileNames: (chunkInfo) => {
							if (chunkInfo.name.includes('transcription.worker')) {
								return 'js/transcription.worker.mjs'
							}
							return 'js/[name].js'
						},
					},
				},
			},
		},
	},
)
