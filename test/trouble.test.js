import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseUsdt } from '../src/money.js'
import { openDesk } from './desk.js'

test('a payer hears "do not pay again" while one node is down and the payment cannot be confirmed', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { invoices, pay, scan, tron, call } = await openDesk()
  const invoice = await invoices.create({ title: 'Book', amount: '25', hours: 2 })
  pay(parseUsdt(invoice.amount))
  tron.down.add('two.test')
  await scan()
  t.mock.timers.setTime(Date.now() + 120_000)
  await scan()
  const page = async () => (await call(`/api/pay/${invoice.id}`)).json()
  assert.equal((await page()).chainProblem, true)
  tron.down.clear()
  await scan()
  const after = await page()
  assert.deepEqual([after.chainProblem, after.invoice.status], [false, 'paid'])
})
