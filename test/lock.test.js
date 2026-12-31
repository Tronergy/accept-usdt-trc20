import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { openDatabase } from '../src/db.js'
import { lockFolder } from '../src/lock.js'

const FAST = { every: 20, stale: 400, patience: 1_000 }
const folder = () => {
  const path = mkdtempSync(join(tmpdir(), 'accept-lock-'))
  after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

test('a second copy does not open the folder of a running one, and starts when the first has stopped', async () => {
  const path = folder()
  const unlock = await lockFolder(path, FAST)
  await assert.rejects(lockFolder(path, FAST), /Another copy/)
  const waiting = lockFolder(path, FAST)
  setTimeout(unlock, 100)
  ;(await waiting)()
})

test('after a crash exactly one of two waiting copies goes on', async () => {
  const path = folder()
  writeFileSync(join(path, 'in-use'), 'crashed')
  const results = await Promise.allSettled([lockFolder(path, FAST), lockFolder(path, FAST)])
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  results.find((result) => result.status === 'fulfilled').value()
})

test('the second database on one folder waits for the first to close and finds its data', { timeout: 40_000 }, async () => {
  const path = folder()
  const first = await openDatabase({ dataDir: path })
  await first.query('create table proof (value text)')
  let opened = false
  const waiting = openDatabase({ dataDir: path }).then((db) => { opened = true; return db })
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  assert.equal(opened, false)
  await first.query("insert into proof values ('kept')")
  await first.close()
  const second = await waiting
  assert.deepEqual(await second.query('select value from proof'), [{ value: 'kept' }])
  await second.close()
})
