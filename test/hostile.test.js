import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseUsdt } from '../src/money.js'
import { CUSTOMER, SHOP, openDesk } from './desk.js'
import { FAKE_USDT } from './fake-tron.js'

const start = async (options) => {
  const desk = await openDesk(options)
  const invoice = await desk.invoices.create({ title: 'Book', amount: '25' })
  return { ...desk, invoice, units: parseUsdt(invoice.amount), status: async () => (await desk.invoices.get(invoice.id)).status }
}

test('a fake token with the symbol USDT pays nothing', async () => {
  const { pay, units, scan, status, invoices } = await start()
  pay(units, {}, { token: FAKE_USDT })
  await scan()
  assert.equal(await status(), 'open')
  assert.deepEqual(await invoices.unmatched(), [])
})

test('a reverted transfer that the list still shows pays nothing', async () => {
  const { pay, units, scan, status } = await start()
  pay(units, { failed: true })
  await scan()
  assert.equal(await status(), 'open')
})

test('two transfers in one transaction count together, and only the part for the shop', async () => {
  const { tron, units, scan, status } = await start()
  tron.add([{ from: CUSTOMER, to: SHOP, units: units - 5_000_000n }, { from: CUSTOMER, to: CUSTOMER, units: 9n }, { from: CUSTOMER, to: SHOP, units: 5_000_000n }])
  await scan()
  assert.equal(await status(), 'paid')
})

test('one unit less or more is not the payment', async () => {
  const { pay, units, scan, status, invoices } = await start()
  pay(units - 1n)
  pay(units + 1n)
  await scan()
  assert.equal(await status(), 'open')
  assert.equal((await invoices.unmatched()).length, 2)
})

test('not final, then dropped: never paid', async () => {
  const { pay, units, scan, status, tron } = await start()
  const transaction = pay(units, { final: false })
  await scan()
  assert.equal(await status(), 'open')
  tron.all.splice(tron.all.indexOf(transaction), 1)
  await scan()
  assert.equal(await status(), 'open')
})

test('a node that lags or answers from another network delays the payment, it does not lose it', async () => {
  const { pay, units, scan, status, tron } = await start()
  pay(units)
  tron.lagging.add('two.test')
  await scan()
  assert.equal(await status(), 'open')
  tron.lagging.clear()
  await scan()
  assert.equal(await status(), 'paid')
})

test('a stop between saving the payment and onPaid: the next start runs onPaid', async () => {
  const seen = []
  const first = await start({ onPaid: () => { throw new Error('stopped here') } })
  first.pay(first.units)
  await first.scan()
  const second = await openDesk({ share: first, tron: first.tron, onPaid: (invoice) => { seen.push(invoice.id) } })
  await second.scan()
  assert.deepEqual(seen, [first.invoice.id])
})
