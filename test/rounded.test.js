import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseUsdt } from '../src/money.js'
import { openDesk } from './desk.js'

test('a payment that an exchange rounded to cents never pays the invoice of somebody else', async () => {
  const { invoices, pay, scan } = await openDesk()
  for (let index = 0; index < 90; index++) await invoices.create({ title: `Order ${index}`, amount: '25' })
  for (let cents = 1n; cents <= 9n; cents++) pay(25_000_000n + cents * 10_000n)
  await scan()
  assert.deepEqual((await invoices.list()).filter((invoice) => invoice.status === 'paid'), [])
  assert.equal((await invoices.unmatched()).length, 9)
})

test('a payment that is a whole USDT short does not pay a cheaper invoice while other digits are free', async () => {
  const { invoices, pay, scan } = await openDesk()
  for (let index = 0; index < 45; index++) await invoices.create({ title: `Cheap ${index}`, amount: '24' })
  for (let index = 0; index < 45; index++) pay(parseUsdt((await invoices.create({ title: `Dear ${index}`, amount: '25' })).amount) - 1_000_000n)
  await scan()
  assert.deepEqual((await invoices.list()).filter((invoice) => invoice.status === 'paid'), [])
})
