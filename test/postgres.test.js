import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openDatabase } from '../src/db.js'
import { createInvoices } from '../src/invoices.js'
import { parseUsdt } from '../src/money.js'

// The other tests use PGlite. This one runs in CI against a real server, with several connections at once.
test('PostgreSQL: parallel invoices and one payment used once', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const db = await openDatabase({ databaseUrl: process.env.TEST_DATABASE_URL, demo: false })
  await db.query('truncate received, invoices, payouts, cursors')
  const invoices = createInvoices({ db, network: 'mainnet', receiveAddress: 'shop' })
  const made = await Promise.all([1, 2, 3, 4].map(() => invoices.create({ title: 'Book', amount: '25' })))
  assert.equal(new Set(made.map((invoice) => invoice.amount)).size, 4)
  const payment = { invoiceId: made[0].id, txid: 'a'.repeat(64), from: 'customer', to: 'shop', units: parseUsdt(made[0].amount), at: Date.now() }
  const results = await Promise.all([1, 2, 3].map(() => invoices.settle(payment)))
  assert.deepEqual(results.filter(Boolean).length, 1)
  assert.equal((await invoices.get(made[0].id)).status, 'paid')
  await db.close()
})

test('PostgreSQL: two copies can start at the same moment on an empty database', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const { default: pg } = await import('pg')
  const admin = new pg.Client(process.env.TEST_DATABASE_URL)
  await admin.connect()
  try {
    for (let round = 0; round < 3; round++) {
      await admin.query('drop table if exists received, invoices, payouts, cursors')
      const opened = await Promise.all([1, 2, 3].map(() => openDatabase({ databaseUrl: process.env.TEST_DATABASE_URL, demo: false })))
      await Promise.all(opened.map((db) => db.close()))
    }
  } finally {
    await admin.end()
  }
})
