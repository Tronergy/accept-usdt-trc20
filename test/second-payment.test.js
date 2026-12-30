import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseUsdt } from '../src/money.js'
import { openDesk } from './desk.js'

test('a customer who pays twice is seen, also when no other invoice waits', async () => {
  const { invoices, pay, scan } = await openDesk()
  const invoice = await invoices.create({ title: 'Book', amount: '25' })
  pay(parseUsdt(invoice.amount))
  await scan()
  const second = pay(parseUsdt(invoice.amount))
  await scan()
  assert.deepEqual((await invoices.unmatched()).map((money) => money.txid), [second.txid])
})
