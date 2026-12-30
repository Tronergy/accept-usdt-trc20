import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseUsdt } from '../src/money.js'
import { CUSTOMER, SHOP, openDesk } from './desk.js'

const NEW = 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G'

test('after RECEIVE_ADDRESS changed, an open invoice still finds the payment to its old address', async () => {
  const before = await openDesk()
  const old = await before.invoices.create({ title: 'Book', amount: '25' })
  const after = await openDesk({ share: before, tron: before.tron, env: { RECEIVE_ADDRESS: NEW } })
  const fresh = await after.invoices.create({ title: 'Pen', amount: '3' })
  assert.equal((await (await after.call(`/api/pay/${old.id}`)).json()).payTo.address, SHOP)
  assert.equal((await (await after.call(`/api/pay/${fresh.id}`)).json()).payTo.address, NEW)
  before.pay(parseUsdt(old.amount))
  after.tron.add([{ from: CUSTOMER, to: NEW, units: parseUsdt(fresh.amount) }])
  await after.scan() // the open page may have started one before the payments
  await after.scan()
  assert.equal((await after.invoices.get(old.id)).status, 'paid')
  assert.equal((await after.invoices.get(fresh.id)).status, 'paid')
})

test('test money on Nile does not pay a mainnet invoice in the same database', async () => {
  const real = await openDesk()
  const invoice = await real.invoices.create({ title: 'Book', amount: '25', reference: '1042' })
  const nile = await openDesk({ share: real, env: { TRON_NETWORK: 'nile' } })
  nile.pay(parseUsdt(invoice.amount))
  await nile.scan()
  assert.equal((await real.invoices.get(invoice.id)).status, 'open')
  await assert.rejects(nile.invoices.create({ title: 'Book', amount: '25', reference: '1042' }), /another network/)
})

test('invoices from before this change belong to the address of the settings', async () => {
  const old = await openDesk()
  const invoice = await old.invoices.create({ title: 'Book', amount: '25' })
  await old.db.query('update invoices set network = null, pay_to = null')
  const upgraded = await openDesk({ share: old, tron: old.tron })
  upgraded.pay(parseUsdt(invoice.amount))
  await upgraded.scan()
  assert.equal((await upgraded.invoices.get(invoice.id)).status, 'paid')
})
