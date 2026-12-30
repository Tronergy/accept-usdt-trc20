import { randomBytes, randomInt } from 'node:crypto'
import { isDuplicate } from './db.js'
import { formatUsdt, parseUsdt } from './money.js'

const DAY = 86_400_000
/** How long an unpaid or just paid amount stays reserved, so that a late or second payment cannot hit another invoice. */
export const HOLD = 7 * DAY
const TAILS = 99
/** Block times and the clock of this server can differ a little. */
const CLOCK_SLACK = 10_000

export function createInvoices({ db, now = Date.now }) {
  const view = (row) => ({
    id: row.id,
    reference: row.reference,
    title: row.title,
    price: formatUsdt(row.base_units),
    amount: formatUsdt(row.amount_units),
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
    status: row.paid_tx ? 'paid' : Number(row.expires_at) <= now() ? 'expired' : 'open',
    paidTx: row.paid_tx,
    paidFrom: row.paid_from,
    paidAt: row.paid_at === null ? null : Number(row.paid_at),
    late: row.paid_at !== null && Number(row.paid_at) > Number(row.expires_at),
  })

  const byReference = async (reference) => (await db.query('select * from invoices where reference = $1', [reference]))[0]

  return {
    /**
     * Each waiting invoice has its own amount: the price plus 0.001 to 0.099 USDT. That is how a payment finds
     * its invoice, because a USDT transfer has no field for a message.
     */
    async create({ title, amount, hours = 24, reference = null }) {
      const name = String(title ?? '').trim()
      if (!name || name.length > 200) throw new TypeError('Write a title of 1 to 200 characters.')
      const base = parseUsdt(amount, 2)
      if (base < 10_000n) throw new TypeError('The smallest invoice is 0.01 USDT.')
      if (!(Number.isFinite(hours) && hours >= 0.25 && hours <= 24 * 60)) throw new TypeError('An invoice can stay open from 15 minutes to 60 days.')
      if (reference !== null && (typeof reference !== 'string' || !reference || reference.length > 200)) throw new TypeError('A reference has 1 to 200 characters.')

      const same = (row) => {
        if (BigInt(row.base_units) !== base || row.title !== name) throw new TypeError('This reference already belongs to another invoice.')
        return view(row)
      }
      if (reference !== null) {
        const known = await byReference(reference)
        if (known) return same(known)
      }

      const time = now()
      await db.query('update invoices set released = true where paid_tx is null and not released and expires_at < $1', [time - HOLD])
      for (let attempt = 0; attempt < 5; attempt++) {
        const taken = await db.query(
          'select amount_units from invoices where amount_units between $1 and $2 and ((paid_tx is null and not released) or paid_at > $3)',
          [(base + 1_000n).toString(), (base + BigInt(TAILS) * 1_000n).toString(), time - HOLD],
        )
        const used = new Set(taken.map((row) => String(row.amount_units)))
        const free = Array.from({ length: TAILS }, (_, tail) => base + BigInt(tail + 1) * 1_000n).filter((units) => !used.has(units.toString()))
        if (free.length === 0) throw new TypeError(`${TAILS} invoices with this price are waiting. Change the price by 0.10 USDT or wait until one ends.`)
        const units = free[randomInt(free.length)]
        try {
          const [row] = await db.query(
            'insert into invoices (id, reference, title, base_units, amount_units, created_at, expires_at) values ($1, $2, $3, $4, $5, $6, $7) returning *',
            [randomBytes(16).toString('base64url'), reference, name, base.toString(), units.toString(), time, time + Math.round(hours * 3_600_000)],
          )
          return view(row)
        } catch (error) {
          if (!isDuplicate(error)) throw error
          const known = reference !== null && (await byReference(reference))
          if (known) return same(known)
        }
      }
      throw new Error('Too many invoices at the same moment. Try again.')
    },

    async get(id) {
      const [row] = await db.query('select * from invoices where id = $1', [id])
      return row ? view(row) : null
    },

    list: async () => (await db.query('select * from invoices order by created_at desc limit 200')).map(view),

    /** The invoice that waits for exactly this amount and existed before the transfer. */
    async waitingFor({ units, at }) {
      const [row] = await db.query('select * from invoices where amount_units = $1 and paid_tx is null and not released and created_at <= $2', [units.toString(), at + CLOCK_SLACK])
      return row ? view(row) : null
    },

    oldestWaiting: async () => {
      const [row] = await db.query('select min(created_at) as at from invoices where paid_tx is null and not released')
      return row.at === null ? null : Number(row.at)
    },

    /** Saves a checked payment. The transaction ID and the invoice can each be used once. */
    settle: ({ invoiceId, txid, from, units, at }) =>
      db.transaction(async (query) => {
        const added = await query(
          'insert into received (txid, from_address, units, at, invoice_id) values ($1, $2, $3, $4, $5) on conflict (txid) do nothing returning txid',
          [txid, from, units.toString(), at, invoiceId],
        )
        if (added.length === 0) return false
        const paid = await query('update invoices set paid_tx = $2, paid_from = $3, paid_at = $4 where id = $1 and paid_tx is null returning id', [invoiceId, txid, from, at])
        if (paid.length === 0) throw new Error(`Invoice ${invoiceId} was paid at the same moment by another transfer`)
        return true
      }),

    /** Money that came without a matching invoice. A person has to look at it. */
    keepUnmatched: ({ txid, from, units, at, note }) =>
      db.query('insert into received (txid, from_address, units, at, note) values ($1, $2, $3, $4, $5) on conflict (txid) do nothing', [txid, from, units.toString(), at, note]),

    isKnown: async (txid) => (await db.query('select 1 from received where txid = $1', [txid])).length > 0,

    unmatched: async () =>
      (await db.query('select * from received where invoice_id is null and not closed order by at desc limit 200')).map((row) => ({
        txid: row.txid,
        from: row.from_address,
        amount: formatUsdt(row.units),
        at: Number(row.at),
        note: row.note,
      })),

    /** A person decided: this transfer pays that invoice, for example because an exchange rounded the amount. */
    assign: ({ txid, invoiceId }) =>
      db.transaction(async (query) => {
        const [money] = await query('select * from received where txid = $1 and invoice_id is null and not closed for update', [txid])
        if (!money) throw new TypeError('This payment is not in the list any more.')
        const paid = await query('update invoices set paid_tx = $2, paid_from = $3, paid_at = $4 where id = $1 and paid_tx is null returning id', [invoiceId, txid, money.from_address, money.at])
        if (paid.length === 0) throw new TypeError('This invoice is paid already or does not exist.')
        await query('update received set invoice_id = $2 where txid = $1', [txid, invoiceId])
      }),

    close: (txid) => db.query('update received set closed = true where txid = $1 and invoice_id is null', [txid]),

    async handle(onPaid) {
      const rows = await db.query('select * from invoices where paid_tx is not null and handled_at is null order by paid_at limit 50')
      for (const row of rows) {
        try {
          await onPaid(view(row))
          await db.query('update invoices set handled_at = $2 where id = $1', [row.id, now()])
        } catch (error) {
          console.error(`onPaid failed for invoice ${row.id}, it runs again later:`, error)
        }
      }
    },
  }
}
