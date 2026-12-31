import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '../..')
const info = fs.readFileSync(path.join(root, 'appinfo/info.xml'), 'utf8')
const [, version] = info.match(/<version>(.+?)<\/version>/)

/** The app store keeps a picture by its address. With "main" in it, 1.4.0 had the pictures of 1.3.0 there. */
describe('the pictures for the app store', () => {
    const addresses = [...info.matchAll(/<screenshot(?: small-thumbnail="(.+?)")?>(.+?)<\/screenshot>/g)].flatMap(([, small, large]) => small ? [small, large] : [large])

    it('are all found', () => expect(addresses.length).toBeGreaterThan(info.match(/<screenshot/g).length))

    it.each(addresses)('%s belongs to this version, and is there', (address) => {
        const [, tag, file] = address.match(/^https:\/\/raw\.githubusercontent\.com\/LexioJ\/scribe\/(.+?)\/(docs\/images\/.+)$/)
        // GitHub makes the tag with the release, and only then the store is told: build/build-appstore.sh
        expect(tag).toBe(`v${version}`)
        expect(fs.existsSync(path.join(root, file))).toBe(true)
    })

    it('the version is the same everywhere', () => {
        const read = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'))
        expect([read('package.json').version, read('package-lock.json').version, read('package-lock.json').packages[''].version]).toEqual([version, version, version])
    })
})
