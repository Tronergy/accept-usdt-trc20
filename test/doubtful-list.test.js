import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseUsdt } from '../src/money.js'
import { CUSTOMER, SHOP, openDesk } from './desk.js'

test('a list that repeats a page does not double the payment', async () => {
  const { invoices, pay, scan, tron } = await openDesk()
  const invoice = await invoices.create({ title: 'Book', amount: '25' })
  tron.repeat = true
  pay(parseUsdt(invoice.amount))
  await scan()
  assert.equal((await invoices.get(invoice.id)).status, 'paid')
  assert.deepEqual(await invoices.unmatched(), [])
})

test('the owner cannot assign a transfer that the nodes do not confirm', async () => {
  const { invoices, pay, scan, tron, call } = await openDesk()
  const cookie = (await call('/api/admin/login', { password: 'correct horse battery' })).headers.get('set-cookie').split(';')[0]
  const invoice = await invoices.create({ title: 'Book', amount: '25' })
  const reverted = pay(parseUsdt(invoice.amount), { failed: true })
  const good = pay(25_000_000n)
  await scan()
  const assign = (txid) => call('/api/admin/unmatched/assign', { txid, invoiceId: invoice.id }, { cookie })
  const refused = await assign(reverted.txid)
  assert.equal(refused.status, 400)
  assert.match((await refused.json()).error, /reverted/)
  assert.equal((await invoices.get(invoice.id)).status, 'open')

  tron.down.add('two.test')
  assert.equal((await assign(good.txid)).status, 400)
  tron.down.clear()
  assert.equal((await assign(good.txid)).status, 200)
  assert.equal((await invoices.get(invoice.id)).status, 'paid')
})

test('two equal transfers in one transaction are still counted twice', async () => {
  const { invoices, scan, tron } = await openDesk()
  await invoices.create({ title: 'Book', amount: '25' })
  tron.add([{ from: CUSTOMER, to: SHOP, units: 3_000_000n }, { from: CUSTOMER, to: SHOP, units: 3_000_000n }])
  await scan()
  assert.equal((await invoices.unmatched())[0].amount, '6.00')
})

test('a list that repeats a page does not hide a payout that was sent', async () => {
  const { payouts, scan, tron } = await openDesk()
  await payouts.add(`Anna, ${CUSTOMER}, 120.50`)
  tron.repeat = true
  tron.add([{ from: SHOP, to: CUSTOMER, units: 120_500_000n }])
  await scan()
  assert.equal((await payouts.list())[0].status, 'paid')
})
