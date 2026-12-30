import { randomBytes } from 'node:crypto'
import { isTronAddress } from './address.js'
import { isUsdtContract } from './config.js'
import { isDuplicate } from './db.js'
import { formatUsdt, parseUsdt } from './money.js'

export const MAX_LINES = 200
/** Block times and the clock of this server can differ a little. */
const CLOCK_SLACK = 10_000

/** Reads lines like "Anna, T..., 120.50". Collects every mistake, so that a person can fix all of them at once. */
export function parsePayoutList(text, { ownAddress }) {
  const rows = []
  const errors = []
  const seen = new Map()
  const lines = String(text ?? '').split(/\r?\n/)
  lines.forEach((line, position) => {
    if (!line.trim()) return
    const number = position + 1
    const cells = line.split(/[\t;]|,/).map((cell) => cell.trim())
    if (rows.length === 0 && errors.length === 0 && cells.at(-1)?.toLowerCase() === 'amount') return
    if (cells.length !== 3) return errors.push({ line: number, message: 'Write three parts: name, address, amount. Use a dot for decimals.' })
    const [name, address, amount] = cells
    if (!name || name.length > 100) return errors.push({ line: number, message: 'The name is missing or too long.' })
    if (!isTronAddress(address)) return errors.push({ line: number, message: 'This is not a valid TRON address. One wrong letter is enough.' })
    if (isUsdtContract(address)) return errors.push({ line: number, message: 'This is the address of the USDT contract. Money sent there is lost.' })
    if (address === ownAddress) return errors.push({ line: number, message: 'This is your own payout wallet.' })
    let units
    try {
      units = parseUsdt(amount)
    } catch (error) {
      return errors.push({ line: number, message: error.message })
    }
    if (units === 0n) return errors.push({ line: number, message: 'The amount is zero.' })
    const key = `${address}:${units}`
    if (seen.has(key)) return errors.push({ line: number, message: `Same address and amount as line ${seen.get(key)}. Put both into one payment.` })
    seen.set(key, number)
    rows.push({ line: number, name, address, units })
  })
  if (rows.length === 0 && errors.length === 0) errors.push({ line: 1, message: 'The list is empty.' })
  if (rows.length > MAX_LINES) errors.push({ line: MAX_LINES + 1, message: `One list can have up to ${MAX_LINES} payments.` })
  return { rows, errors }
}

export function createPayouts({ db, ownAddress, network, now = Date.now }) {
  const view = (row) => ({
    id: row.id,
    name: row.name,
    address: row.address,
    amount: formatUsdt(row.units),
    createdAt: Number(row.created_at),
    status: row.paid_tx ? 'paid' : row.cancelled_at !== null ? 'cancelled' : row.marked_sent_at !== null ? 'checking' : 'to_pay',
    markedSentAt: row.marked_sent_at === null ? null : Number(row.marked_sent_at),
    paidTx: row.paid_tx?.split(':')[0] ?? null,
    paidAt: row.paid_at === null ? null : Number(row.paid_at),
  })

  return {
    /** Saves the whole list or nothing. */
    async add(text) {
      const { rows, errors } = parsePayoutList(text, { ownAddress })
      if (errors.length > 0) return { errors }
      let current
      try {
        await db.transaction(async (query) => {
          for (const row of rows) {
            current = row
            await query('insert into payouts (id, name, address, units, created_at, network) values ($1, $2, $3, $4, $5, $6)', [
              randomBytes(12).toString('base64url'), row.name, row.address, row.units.toString(), now(), network,
            ])
          }
        })
      } catch (error) {
        if (!isDuplicate(error)) throw error
        return { errors: [{ line: current.line, message: 'A payment with this address and amount is waiting already.' }] }
      }
      return { added: rows.length, errors: [] }
    },

    list: async () => (await db.query('select * from payouts where network = $1 order by (paid_tx is null and cancelled_at is null) desc, created_at desc, name limit 500', [network])).map(view),

    async get(id) {
      const [row] = await db.query('select * from payouts where id = $1 and network = $2', [id, network])
      return row ? view(row) : null
    },

    /** The person says that they sent it. Only the chain can turn it into paid. */
    markSent: (id) => db.query('update payouts set marked_sent_at = $2 where id = $1 and paid_tx is null and cancelled_at is null and marked_sent_at is null', [id, now()]),
    unmarkSent: (id) => db.query('update payouts set marked_sent_at = null where id = $1 and paid_tx is null and cancelled_at is null', [id]),
    cancel: async (id) => (await db.query('update payouts set cancelled_at = $2 where id = $1 and paid_tx is null and marked_sent_at is null and cancelled_at is null returning id', [id, now()])).length > 0,

    async waitingFor({ to, units, at }) {
      const [row] = await db.query('select * from payouts where address = $1 and units = $2 and paid_tx is null and cancelled_at is null and created_at <= $3 and network = $4', [to, units.toString(), at + CLOCK_SLACK, network])
      return row ? view(row) : null
    },

    oldestWaiting: async () => {
      const [row] = await db.query('select min(created_at) as at from payouts where paid_tx is null and cancelled_at is null and network = $1', [network])
      return row.at === null ? null : Number(row.at)
    },

    isKnown: async (txid, to) => (await db.query('select 1 from payouts where paid_tx = $1', [`${txid}:${to}`])).length > 0,

    /** paid_tx also holds the recipient, because one transaction can pay several people. */
    settle: ({ id, txid, to, at }) => db.query('update payouts set paid_tx = $2, paid_at = $3 where id = $1 and paid_tx is null', [id, `${txid}:${to}`, at]),
  }
}
