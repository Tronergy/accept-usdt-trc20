import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { readConfig } from '../src/config.js'
import { createDemoChain } from '../src/demo-chain.js'
import { HOLD } from '../src/invoices.js'
import { parseUsdt } from '../src/money.js'
import { setUp } from '../src/setup.js'

const SHOP = 'TBkeDcexBphUUSU6y4DnZsY4MpdeKJnTJN'
const ANNA = 'THEoo4gXfWMjuNyn8w8TMV1JvviFQxg45N'
const open = []
after(() => Promise.all(open.map((desk) => desk.db.close())))

// A real address in the settings, a chain in memory and a database in memory: no test can touch the network.
async function desk({ onPaid = () => {}, change = (chain) => chain } = {}) {
  const chain = createDemoChain()
  const config = { ...readConfig({ RECEIVE_ADDRESS: SHOP, ADMIN_PASSWORD: 'correct horse battery', API_TOKEN: 'a'.repeat(24), FEE_PROVIDER: 'none' }), demo: false }
  const made = await setUp({ ...config, demo: true, receiveAddress: SHOP, payoutAddress: SHOP }, { chain: change(chain), onPaid, minGap: 0 })
  open.push(made)
  return { ...made, chain, scan: () => made.watcher.check({ force: true }) }
}
const tx = (number) => number.toString(16).padStart(64, '0')

test('an exact payment settles its invoice once and runs onPaid once', async () => {
  const seen = []
  const { invoices, chain, scan } = await desk({ onPaid: (invoice) => { seen.push(invoice.id) } })
  const invoice = await invoices.create({ title: 'Book', amount: '25' })
  const other = await invoices.create({ title: 'Book', amount: '25' })
  assert.notEqual(invoice.amount, other.amount)
  chain.add({ txid: tx(1), to: SHOP, units: parseUsdt(invoice.amount) })
  await scan(); await scan(); await scan()
  assert.equal((await invoices.get(invoice.id)).status, 'paid')
  assert.equal((await invoices.get(other.id)).status, 'open')
  assert.deepEqual(seen, [invoice.id])
  assert.deepEqual(await invoices.unmatched(), [])
})

test('a rounded amount and a second payment wait for a person', async () => {
  const { invoices, chain, scan } = await desk()
  const invoice = await invoices.create({ title: 'Book', amount: '25' })
  chain.add({ txid: tx(1), to: SHOP, units: parseUsdt('25') })
  await scan()
  assert.equal((await invoices.get(invoice.id)).status, 'open')
  assert.equal((await invoices.unmatched()).length, 1)
  await invoices.assign({ txid: tx(1), invoiceId: invoice.id })
  assert.equal((await invoices.get(invoice.id)).status, 'paid')
  await assert.rejects(invoices.assign({ txid: tx(1), invoiceId: invoice.id }), TypeError)

  await invoices.create({ title: 'keeps the reader awake', amount: '1' })
  chain.add({ txid: tx(2), to: SHOP, units: parseUsdt(invoice.amount) })
  await scan()
  assert.deepEqual((await invoices.unmatched()).map((money) => money.txid), [tx(2)])
})

test('a transfer older than the invoice does not pay it', async () => {
  const { invoices, chain, scan } = await desk()
  const invoice = await invoices.create({ title: 'Book', amount: '25' })
  chain.add({ txid: tx(1), to: SHOP, units: parseUsdt(invoice.amount), at: Date.now() - 30_000 })
  await scan()
  assert.equal((await invoices.get(invoice.id)).status, 'open')
})

test('nothing is saved while the nodes are unsure, and the payment is found later', async () => {
  let reason = 'node_unavailable'
  const { invoices, chain, scan, db } = await desk({
    change: (chain) => ({ ...chain, verify: async (input) => (reason ? { ok: false, reason } : chain.verify(input)) }),
  })
  const invoice = await invoices.create({ title: 'Book', amount: '25' })
  chain.add({ txid: tx(1), to: SHOP, units: parseUsdt(invoice.amount) })
  chain.add({ txid: tx(2), to: SHOP, units: parseUsdt('7'), at: Date.now() + 5 })
  await scan()
  reason = 'not_final'
  await scan()
  assert.equal((await invoices.get(invoice.id)).status, 'open')
  assert.deepEqual(await db.query('select * from cursors'), [])
  reason = null
  await scan()
  assert.equal((await invoices.get(invoice.id)).status, 'paid')
})

test('a busy address is read to the end, also when one read does not hold everything', async () => {
  const { invoices, chain, scan } = await desk({
    change: (chain) => ({ ...chain, transfers: async (input) => {
      const { transfers } = await chain.transfers(input)
      return { transfers: transfers.slice(0, 3), complete: transfers.length <= 3 }
    } }),
  })
  const invoice = await invoices.create({ title: 'Book', amount: '25' })
  for (let index = 1; index <= 10; index++) chain.add({ txid: tx(index), to: SHOP, units: parseUsdt('3'), at: Date.now() + index })
  chain.add({ txid: tx(11), to: SHOP, units: parseUsdt(invoice.amount), at: Date.now() + 11 })
  await scan()
  assert.equal((await invoices.get(invoice.id)).status, 'paid')
})

test('the nodes have the last word over the list', async () => {
  const { invoices, chain, scan } = await desk({ change: (chain) => ({ ...chain, verify: async () => ({ ok: false, reason: 'too_little' }) }) })
  const invoice = await invoices.create({ title: 'Book', amount: '25' })
  chain.add({ txid: tx(1), to: SHOP, units: parseUsdt(invoice.amount) })
  await scan()
  assert.equal((await invoices.get(invoice.id)).status, 'open')
  assert.match((await invoices.unmatched())[0].note, /too_little/)
})

test('onPaid runs again after it failed', async () => {
  let runs = 0
  const { invoices, chain, scan } = await desk({ onPaid: () => { runs += 1; if (runs === 1) throw new Error('mail server is down') } })
  const invoice = await invoices.create({ title: 'Book', amount: '25' })
  chain.add({ txid: tx(1), to: SHOP, units: parseUsdt(invoice.amount) })
  await scan(); await scan(); await scan()
  assert.equal(runs, 2)
})

test('99 invoices with one price get 99 amounts, also at the same moment, and number 100 is refused', async () => {
  const { invoices } = await desk()
  const made = []
  for (let round = 0; round < 33; round++) made.push(...await Promise.all([1, 2, 3].map(() => invoices.create({ title: 'Book', amount: '25' }))))
  assert.equal(new Set(made.map((invoice) => invoice.amount)).size, 99)
  await assert.rejects(invoices.create({ title: 'Book', amount: '25' }), /waiting/)
  await invoices.create({ title: 'Book', amount: '25.1' })
})

test('the amount of an ended or paid invoice stays reserved', async () => {
  const { invoices, chain, scan, db } = await desk()
  const invoice = await invoices.create({ title: 'Book', amount: '25', hours: 1 })
  await db.query('update invoices set created_at = created_at - 7200000, expires_at = expires_at - 7200000')
  assert.equal((await invoices.get(invoice.id)).status, 'expired')
  chain.add({ txid: tx(1), to: SHOP, units: parseUsdt(invoice.amount) })
  await scan()
  const paid = await invoices.get(invoice.id)
  assert.equal(paid.status, 'paid')
  assert.equal(paid.late, true)
  for (let index = 0; index < 98; index++) assert.notEqual((await invoices.create({ title: 'Book', amount: '25' })).amount, invoice.amount)
  await assert.rejects(invoices.create({ title: 'Book', amount: '25' }), /waiting/)
  await db.query('update invoices set paid_at = paid_at - $1 where id = $2', [HOLD + 1000, invoice.id])
  assert.equal((await invoices.create({ title: 'Book', amount: '25' })).amount, invoice.amount)
})

test('the same reference gives the same invoice', async () => {
  const { invoices } = await desk()
  const [first, second] = await Promise.all([1, 2].map(() => invoices.create({ title: 'Order 7', amount: '9.90', reference: 'order-7' })))
  assert.equal(first.id, second.id)
  await assert.rejects(invoices.create({ title: 'Order 7', amount: '9.91', reference: 'order-7' }), TypeError)
})

test('a payout is paid only by a final transfer of the exact amount', async () => {
  const { payouts, chain, scan } = await desk()
  assert.deepEqual(await payouts.add(`Anna, ${ANNA}, 120.50`), { added: 1, errors: [] })
  assert.equal((await payouts.add(`Anna, ${ANNA}, 120.5`)).errors.length, 1)
  const [payout] = await payouts.list()
  await payouts.markSent(payout.id)
  assert.equal(await payouts.cancel(payout.id), false)
  chain.add({ txid: tx(1), from: SHOP, to: ANNA, units: parseUsdt('120.49') })
  await scan()
  assert.equal((await payouts.get(payout.id)).status, 'checking')
  chain.add({ txid: tx(2), from: SHOP, to: ANNA, units: parseUsdt('120.5') })
  await scan()
  assert.deepEqual([(await payouts.get(payout.id)).status, (await payouts.get(payout.id)).paidTx], ['paid', tx(2)])

  await payouts.add(`Anna, ${ANNA}, 120.50`)
  await scan()
  assert.equal((await payouts.list()).filter((item) => item.status === 'to_pay').length, 1, 'the old transfer does not pay the new payout')
})

test('a list with one mistake saves nothing', async () => {
  const { payouts } = await desk()
  assert.equal((await payouts.add(`Anna, ${ANNA}, 1\nBen, nowhere, 2`)).errors.length, 1)
  await payouts.add(`Anna, ${ANNA}, 5`)
  assert.equal((await payouts.add(`Anna, ${ANNA}, 4\nAnna, ${ANNA}, 5`)).errors[0].line, 2)
  assert.equal((await payouts.list()).length, 1)
})

test('web: the owner needs the password, a customer sees only their invoice', async () => {
  const { app } = await desk()
  const call = (path, body, headers = {}) => app.request(path, body === undefined ? { headers } : { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } })
  assert.equal((await call('/api/admin/overview')).status, 401)
  assert.equal((await call('/api/admin/invoices', { title: 'x', amount: '1' })).status, 401)
  assert.equal((await call('/api/admin/login', { password: 'wrong' })).status, 401)
  assert.equal((await call('/api/invoices', { title: 'x', amount: '1' })).status, 401)

  const login = await call('/api/admin/login', { password: 'correct horse battery' })
  const cookie = login.headers.get('set-cookie').split(';')[0]
  assert.match(login.headers.get('set-cookie'), /HttpOnly/)
  assert.equal((await call('/api/admin/overview', undefined, { cookie: `${cookie}x` })).status, 401)
  const made = await call('/api/admin/invoices', { title: '<b>Book</b>', amount: '25' }, { cookie })
  const { invoice } = await made.json()
  assert.equal((await call('/api/admin/invoices', { title: 'Book', amount: '2,5' }, { cookie })).status, 400)

  const shown = await (await call(`/api/pay/${invoice.id}`)).json()
  assert.equal(shown.payTo.address, SHOP)
  assert.equal('reference' in shown.invoice, false)
  assert.equal((await call('/api/pay/unknown')).status, 404)
  const byToken = await call('/api/invoices', { title: 'Order', amount: '1', reference: 'r1' }, { authorization: `Bearer ${'a'.repeat(24)}` })
  assert.equal(byToken.status, 201)
  assert.equal((await call('/api/admin/login', undefined)).status, 401)
  for (const path of ['/', `/pay/${invoice.id}`, '/assets/pay.js']) assert.equal((await call(path)).status, 200)
  assert.equal((await call('/assets/..%2f..%2fsrc%2fconfig.js')).status, 404)
})
