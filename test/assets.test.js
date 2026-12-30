import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createApp } from '../src/app.js'
import { readConfig } from '../src/config.js'

test('only listed assets are served and local font bytes are preserved', async () => {
  const app = createApp({ config: readConfig({}) })
  for (const font of ['archivo-w62-latin', 'archivo-w100-latin', 'martian-mono-w100-latin']) {
    const response = await app.request(`/assets/${font}.woff2`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'font/woff2')
    assert.match(response.headers.get('content-security-policy'), /font-src 'self'(?:;|$)/)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), readFileSync(new URL(`../public/fonts/${font}.woff2`, import.meta.url)))
  }
  for (const name of ['unknown.woff2', 'constructor', 'fonts%2Farchivo-w62-latin.woff2']) {
    assert.equal((await app.request(`/assets/${name}`)).status, 404)
  }
})
