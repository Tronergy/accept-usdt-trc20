import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseUsdt } from '../src/money.js'
import { openDesk } from './desk.js'

const soon = (work, ms = 3_000) => Promise.race([work, new Promise((_, reject) => setTimeout(() => reject(new Error('still waiting')), ms))])

test('an onPaid that never ends does not stop the search for payments', async () => {
  const { invoices, pay, watcher, scan } = await openDesk({ onPaid: () => new Promise(() => {}), handleWait: 20 })
  const [first, second] = [await invoices.create({ title: 'A', amount: '25' }), await invoices.create({ title: 'B', amount: '30' })]
  pay(parseUsdt(first.amount))
  await soon(scan())
  pay(parseUsdt(second.amount))
  await soon(watcher.check({ force: true }))
  assert.equal((await invoices.get(second.id)).status, 'paid')
})

test('50 invoices whose onPaid always fails do not hold back number 51', async (t) => {
  t.mock.method(console, 'error', () => {})
  const seen = []
  const { db, scan } = await openDesk({ onPaid: (invoice) => { if (invoice.title === 'bad') throw new Error('no'); seen.push(invoice.title) } })
  for (let index = 0; index <= 50; index++) {
    await db.query('insert into invoices (id, title, base_units, amount_units, created_at, expires_at, paid_tx, paid_at, network) values ($1, $2, 1, $3, 1, 2, $1, $3, $4)', [`i${index}`, index === 50 ? 'good' : 'bad', index, 'mainnet'])
  }
  await scan()
  await scan()
  assert.deepEqual(seen, ['good'])
})

test('two copies of the app on one database do not run onPaid at the same time', async () => {
  let runs = 0
  const onPaid = async () => { runs += 1; await new Promise((resolve) => setTimeout(resolve, 200)) }
  const one = await openDesk({ onPaid })
  const two = await openDesk({ onPaid, share: one, tron: one.tron })
  one.pay(parseUsdt((await one.invoices.create({ title: 'A', amount: '25' })).amount))
  await Promise.all([one.scan(), two.scan()])
  await Promise.all([one.scan(), two.scan()])
  assert.equal(runs, 1)
})
