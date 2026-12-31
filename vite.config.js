/**
 * SPDX-FileCopyrightText: 2025 Scribe Contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { createAppConfig } from '@nextcloud/vite-config'
import { copyFileSync, writeFileSync } from 'fs'
import { resolve } from 'path'

// Whisper must not load its program from a CDN, so it comes with the app
const onnxRuntimePlugin = {
	name: 'onnx-runtime',
	writeBundle() {
		for (const file of ['ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm']) {
			copyFileSync(resolve('node_modules/@huggingface/transformers/dist', file), resolve('js', file))
			writeFileSync(resolve('js', `${file}.license`), 'SPDX-License-Identifier: MIT\nSPDX-FileCopyrightText: Microsoft Corporation (ONNX Runtime)\n')
		}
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
	},
	{
		config: {
			plugins: [fsEmptyShimPlugin, onnxRuntimePlugin],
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
