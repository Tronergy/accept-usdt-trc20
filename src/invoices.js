import { randomBytes, randomInt } from 'node:crypto'
import { isDuplicate } from './db.js'
import { formatUsdt, parseUsdt } from './money.js'

const DAY = 86_400_000
/** How long an unpaid or just paid amount stays reserved, so that a late or second payment cannot hit another invoice. */
export const HOLD = 7 * DAY
/** The last digits, 1 to 99, without 10, 20 and so on: a payment that somebody rounded to cents must not fit another invoice. */
const TAILS = Array.from({ length: 99 }, (_, index) => index + 1).filter((tail) => tail % 10 !== 0)
/** Block times and the clock of this server can differ a little. */
const CLOCK_SLACK = 10_000

function within(limit, work) {
  let timer
  const tooLong = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`onPaid took longer than ${limit / 1000} seconds`)), limit) })
  return Promise.race([work, tooLong]).finally(() => clearTimeout(timer))
}

/** An invoice keeps the network and the address that its customer saw, also when the settings change later. */
export function createInvoices({ db, network, receiveAddress, now = Date.now }) {
  const view = (row) => ({
    id: row.id,
    reference: row.reference,
    title: row.title,
    price: formatUsdt(row.base_units),
    amount: formatUsdt(row.amount_units),
    payTo: row.pay_to,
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
        if (row.network !== network) throw new TypeError('This reference already belongs to an invoice on another network.')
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
          'select amount_units from invoices where (paid_tx is null and not released) or paid_at > $1',
          [time - HOLD],
        )
        const used = new Set(taken.map((row) => String(row.amount_units)))
        const free = TAILS.map((tail) => base + BigInt(tail) * 1_000n).filter((units) => !used.has(units.toString()))
        if (free.length === 0) throw new TypeError(`${TAILS.length} invoices with this price are waiting. Change the price by 0.10 USDT or wait until one ends.`)
        // An exchange that takes a fee like 1.00 or 0.50 keeps the last digits. So prefer digits that no other price uses now.
        const digits = (units) => BigInt(units) % 100_000n
        const usedDigits = new Set([...used].map(digits))
        const own = free.filter((units) => !usedDigits.has(digits(units)))
        const pick = own.length > 0 ? own : free
        const units = pick[randomInt(pick.length)]
        try {
          const [row] = await db.query(
            'insert into invoices (id, reference, title, base_units, amount_units, created_at, expires_at, network, pay_to) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *',
            [randomBytes(16).toString('base64url'), reference, name, base.toString(), units.toString(), time, time + Math.round(hours * 3_600_000), network, receiveAddress],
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
      const [row] = await db.query('select * from invoices where id = $1 and network = $2', [id, network])
      return row ? view(row) : null
    },

    list: async () => (await db.query('select * from invoices where network = $1 order by created_at desc limit 200', [network])).map(view),

    /** The invoice that waits for exactly this amount and existed before the transfer. */
    async waitingFor({ units, at, to }) {
      const [row] = await db.query('select * from invoices where amount_units = $1 and paid_tx is null and not released and created_at <= $2 and network = $3 and pay_to = $4', [units.toString(), at + CLOCK_SLACK, network, to])
      return row ? view(row) : null
    },

    /** From when on transfers matter. A paid invoice counts too for a while, because a customer can pay it twice. */
    waitingAddresses: async () => {
      const rows = await db.query('select pay_to, min(created_at) as at from invoices where network = $2 and ((paid_tx is null and not released) or paid_at > $1) group by pay_to', [now() - HOLD, network])
      return rows.map((row) => ({ address: row.pay_to, oldest: Number(row.at) }))
    },

    /** Saves a checked payment. The transaction ID and the invoice can each be used once. */
    settle: ({ invoiceId, txid, from, to, units, at }) =>
      db.transaction(async (query) => {
        const added = await query(
          'insert into received (txid, from_address, units, at, invoice_id, network, to_address) values ($1, $2, $3, $4, $5, $6, $7) on conflict (txid) do nothing returning txid',
          [txid, from, units.toString(), at, invoiceId, network, to],
        )
        if (added.length === 0) return false
        const paid = await query('update invoices set paid_tx = $2, paid_from = $3, paid_at = $4 where id = $1 and paid_tx is null returning id', [invoiceId, txid, from, at])
        if (paid.length === 0) throw new Error(`Invoice ${invoiceId} was paid at the same moment by another transfer`)
        return true
      }),

    /** Money that came without a matching invoice. A person has to look at it. */
    keepUnmatched: ({ txid, from, to, units, at, note }) =>
      db.query('insert into received (txid, from_address, units, at, note, network, to_address) values ($1, $2, $3, $4, $5, $6, $7) on conflict (txid) do nothing', [txid, from, units.toString(), at, note, network, to]),

    isKnown: async (txid) => (await db.query('select 1 from received where txid = $1', [txid])).length > 0,

    async received(txid) {
      const [row] = await db.query('select units, to_address from received where txid = $1 and invoice_id is null and not closed', [txid])
      return row ? { units: BigInt(row.units), to: row.to_address } : null
    },

    unmatched: async () =>
      (await db.query('select * from received where invoice_id is null and not closed and network = $1 order by at desc limit 200', [network])).map((row) => ({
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
        const paid = await query('update invoices set paid_tx = $2, paid_from = $3, paid_at = $4 where id = $1 and paid_tx is null and network = $5 returning id', [invoiceId, txid, money.from_address, money.at, network])
        if (paid.length === 0) throw new TypeError('This invoice is paid already or does not exist.')
        await query('update received set invoice_id = $2 where txid = $1', [txid, invoiceId])
      }),

    close: (txid) => db.query('update received set closed = true where txid = $1 and invoice_id is null', [txid]),

    /** Runs onPaid for paid invoices, first those that were never tried. One that takes longer than `limit` counts as failed. */
    async handle(onPaid, limit = 60_000) {
      const rows = await db.query('select id from invoices where paid_tx is not null and handled_at is null and network = $1 order by coalesce(tried_at, 0), paid_at limit 50', [network])
      for (const { id } of rows) {
        // The claim keeps a second copy of the app away while this one works. After a crash it ends by itself.
        const [row] = await db.query(
          'update invoices set tried_at = $2, claimed_until = $3 where id = $1 and handled_at is null and coalesce(claimed_until, 0) < $2 returning *',
          [id, now(), now() + limit + 5_000],
        )
        if (!row) continue
        try {
          await within(limit, onPaid(view(row)))
          await db.query('update invoices set handled_at = $2 where id = $1', [row.id, now()])
        } catch (error) {
          await db.query('update invoices set claimed_until = null where id = $1', [row.id])
          console.error(`onPaid failed for invoice ${row.id}, it runs again later:`, error)
        }
      }
    },
  }
}
