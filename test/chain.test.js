import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createChain } from '../src/chain.js'
import { createFees } from '../src/fees.js'
import { feeProvider } from '../src/fee-provider.js'

const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
const SHOP = 'TBkeDcexBphUUSU6y4DnZsY4MpdeKJnTJN'
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
const settings = { index: 'https://api.trongrid.io', nodes: ['https://api.trongrid.io', 'https://node.example'], usdt: USDT, tronGridKey: 'secret' }
const item = (id, value, more = {}) => ({ transaction_id: id, from: 'a', to: SHOP, value, type: 'Transfer', block_timestamp: 5, token_info: { address: USDT }, ...more })

test('reads all pages, adds up one transaction and skips other tokens', async () => {
  const asked = []
  const chain = createChain(settings, async (url, init) => {
    asked.push([new URL(url), init.headers])
    return asked.length === 1
      ? json({ data: [item('t1', '5'), item('t1', '6'), item('fake', '9', { token_info: { address: 'Tother' } }), item('ok', '9', { type: 'Approval' })], meta: { fingerprint: 'next' } })
      : json({ data: [item('t2', '7')], meta: {} })
  })
  const { transfers, complete } = await chain.transfers({ address: SHOP, direction: 'in', since: 1 })
  assert.deepEqual(transfers.map((transfer) => [transfer.txid, transfer.units]), [['t1', 11n], ['t2', 7n]])
  assert.ok(complete)
  assert.equal(asked[0][0].searchParams.get('only_confirmed'), 'true')
  assert.equal(asked[0][0].searchParams.get('contract_address'), USDT)
  assert.equal(asked[1][0].searchParams.get('fingerprint'), 'next')
  assert.equal(asked[0][1]['TRON-PRO-API-KEY'], 'secret')
})

test('an error of TronGrid is an error, not an empty list', async () => {
  await assert.rejects(createChain(settings, async () => json({}, 429)).transfers({ address: SHOP, direction: 'in', since: 1 }), /429/)
  await assert.rejects(createChain(settings, async () => json({ success: false })).transfers({ address: SHOP, direction: 'in', since: 1 }))
})

test('the TronGrid key goes only to TronGrid, and the second node is used when the first fails', async () => {
  const keys = {}
  const chain = createChain(settings, async (url, init) => {
    keys[new URL(url).hostname] = init.headers['TRON-PRO-API-KEY']
    return url.includes('trongrid') ? json({}, 500) : json({ result: { result: true }, constant_result: ['0'.repeat(63) + '5'] })
  })
  assert.equal(await chain.balance(SHOP), 5n)
  assert.deepEqual(keys, { 'api.trongrid.io': 'secret', 'node.example': undefined })
})

test('a fee that cannot be read is null and not a guess', async () => {
  const chain = { balance: async () => 0n, energyPrice: async () => 100 }
  const provider = { name: 'Seller', price: async () => ({ trx: '2.9', quotedAt: 'now' }) }
  const known = await createFees({ chain, provider }).forTransfer({ to: SHOP })
  assert.deepEqual([known.energy, known.burnTrx, known.rent.trx], [130_285, '13.0285', '2.9'])
  const noPrice = await createFees({ chain, provider: { name: 'S', price: async () => { throw new Error() } } }).forTransfer({ to: SHOP })
  assert.equal(noPrice.rent, null)
  const noNode = await createFees({ chain: { ...chain, balance: async () => { throw new Error() } }, provider }).forTransfer({ to: SHOP })
  assert.equal(noNode.burnTrx, null)
})

test('Tronergy: an old price is refused, and the link names sender and receiver', async () => {
  const seller = feeProvider('tronergy')
  const answer = (quotedAt) => async () => json({ ok: true, priceTrx: '1.450000', billedEnergy: 65_000, quotedAt })
  assert.equal((await seller.price({ recipientHoldsUsdt: true }, answer(new Date().toISOString()))).trx, '1.450000')
  await assert.rejects(seller.price({ recipientHoldsUsdt: true }, answer('2026-01-01T00:00:00Z')))
  assert.match(seller.orderLink({ from: 'SENDER', to: 'RECEIVER' }), /^https:\/\/dash\.tronergy\.io\/buy\?[^#]+#from=SENDER&to=RECEIVER$/)
  assert.equal(feeProvider('none'), null)
})

test('without a key the calls to TronGrid wait for each other', async () => {
  const times = []
  const chain = createChain({ ...settings, tronGridKey: null, pause: 60 }, async () => { times.push(Date.now()); return json({ data: [], meta: {} }) })
  await Promise.all([1, 2, 3].map(() => chain.transfers({ address: SHOP, direction: 'in', since: 1 })))
  assert.ok(times[1] - times[0] >= 55 && times[2] - times[1] >= 55, times.join())
})
