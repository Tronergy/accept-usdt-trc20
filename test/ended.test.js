import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseUsdt } from '../src/money.js'
import { openDesk } from './desk.js'

test('paid just before the end: the open page of an ended invoice still looks for the payment', async () => {
  const { invoices, db, pay, call } = await openDesk()
  const invoice = await invoices.create({ title: 'Book', amount: '25', hours: 1 })
  await db.query('update invoices set created_at = created_at - 3700000, expires_at = expires_at - 3700000')
  pay(parseUsdt(invoice.amount), { at: Date.now() - 110_000 })
  const page = async () => (await call(`/api/pay/${invoice.id}`)).json()
  assert.equal((await page()).invoice.status, 'expired')
  await new Promise((resolve) => setTimeout(resolve, 300))
  const paid = (await page()).invoice
  assert.deepEqual([paid.status, paid.late], ['paid', false])
})
