import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readConfig } from '../src/config.js'
import { setUp } from '../src/setup.js'

test('real settings without RECEIVE_ADDRESS stop the start, they do not become a demo', () => {
  for (const env of [{ API_TOKEN: 'a'.repeat(24) }, { DATABASE_URL: 'postgres://x' }, { PAYOUT_ADDRESS: 'TBkeDcexBphUUSU6y4DnZsY4MpdeKJnTJN' }, { TRONGRID_API_KEY: 'x' }]) {
    assert.throws(() => readConfig({ ADMIN_PASSWORD: 'correct horse battery', ...env }), /RECEIVE_ADDRESS/)
  }
  assert.ok(readConfig({ ADMIN_PASSWORD: 'correct horse battery' }).demo)
})

test('a simulated payment does not run the code of the shop', async (t) => {
  const lines = []
  t.mock.method(console, 'log', (line) => lines.push(line))
  const { app, invoices, db } = await setUp(readConfig({}), { minGap: 0 })
  const invoice = await invoices.create({ title: 'Book', amount: '25' })
  await app.request(`/api/demo/pay/${invoice.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  assert.equal((await invoices.get(invoice.id)).status, 'paid')
  assert.equal(lines.length, 1)
  assert.match(lines[0], /^DEMO/)
  await db.close()
})
