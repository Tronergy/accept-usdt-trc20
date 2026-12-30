// Finds payments on the chain. The TronGrid list proposes a transfer, chain.verify() asks the nodes, and only
// a final transfer of the exact amount is saved. When something is unclear, nothing is saved and it is read again.

const OVERLAP = 6 * 3_600_000
const DUST = 10_000n
/** One failed read is normal. People only hear about it when it lasts. */
const TROUBLE_AFTER = 60_000
const TRY_AGAIN = new Set(['not_found', 'not_final', 'node_unavailable'])

export function createWatcher({ db, chain, invoices, payouts, config, onPaid, minGap = 5_000, handleWait = 5_000, now = Date.now }) {
  const readCursor = async (name) => {
    const [row] = await db.query('select at from cursors where name = $1', [name])
    return row ? Number(row.at) : null
  }
  const saveCursor = (name, at) =>
    db.query('insert into cursors (name, at) values ($1, $2) on conflict (name) do update set at = greatest(cursors.at, excluded.at)', [name, at])

  /** Gives each new transfer to `take`, oldest first. The cursor stops before the first one that is not clear yet. Returns true if there is one. */
  async function read({ name, address, direction, oldest, take }) {
    if (oldest === null) return false
    const cursor = await readCursor(name)
    let since = Math.max(oldest - 60_000, cursor === null ? 0 : cursor - OVERLAP)
    let clearUntil = null
    let blocked = false
    for (;;) {
      const { transfers, complete } = await chain.transfers({ address, direction, since })
      for (const transfer of transfers) {
        const clear = transfer.units < DUST || (await take(transfer))
        if (!clear) blocked = true
        if (!blocked) clearUntil = transfer.at
      }
      if (clearUntil !== null) await saveCursor(name, clearUntil)
      const last = transfers.at(-1)?.at
      if (complete || last === undefined || last <= since) return blocked
      since = last
    }
  }

  /** Several rows for one transaction are not a sum to trust. The nodes say how much arrived. Null: not clear yet. */
  async function withCheckedUnits(transfer, from) {
    if (!(transfer.rows > 1)) return transfer
    const verdict = await chain.verify({ txid: transfer.txid, to: transfer.to, from, units: transfer.units })
    if (TRY_AGAIN.has(verdict.reason)) return null
    const units = BigInt(verdict.received ?? 0)
    return units > 0n ? { ...transfer, units } : transfer
  }

  async function takeIncoming(listed) {
    if (await invoices.isKnown(listed.txid)) return true
    const transfer = await withCheckedUnits(listed)
    if (!transfer) return false
    const invoice = await invoices.waitingFor(transfer)
    if (!invoice) {
      await invoices.keepUnmatched({ ...transfer, note: 'No invoice waits for this amount.' })
      return true
    }
    const verdict = await chain.verify({ txid: transfer.txid, to: transfer.to, units: transfer.units })
    if (verdict.ok) {
      await invoices.settle({ invoiceId: invoice.id, ...transfer })
      return true
    }
    if (TRY_AGAIN.has(verdict.reason)) return false
    await invoices.keepUnmatched({ ...transfer, note: `The nodes did not confirm this payment: ${verdict.reason}.` })
    return true
  }

  async function takeOutgoing(listed) {
    if (await payouts.isKnown(listed.txid, listed.to)) return true
    const transfer = await withCheckedUnits(listed, config.payoutAddress)
    if (!transfer) return false
    const payout = await payouts.waitingFor(transfer)
    if (!payout) return true
    const verdict = await chain.verify({ txid: transfer.txid, to: transfer.to, from: config.payoutAddress, units: transfer.units })
    if (verdict.ok) await payouts.settle({ id: payout.id, ...transfer })
    return verdict.ok || !TRY_AGAIN.has(verdict.reason)
  }

  const startTime = now()
  const state = {
    lastOk: null,
    error: null,
    get trouble() {
      return this.error !== null && now() - (this.lastOk ?? startTime) > TROUBLE_AFTER ? this.error : null
    },
  }
  let running = null
  let startedAt = 0
  let handling = null

  async function scan() {
    try {
      const network = config.network
      let incoming = false
      for (const { address, oldest } of await invoices.waitingAddresses()) {
        if (await read({ name: `in:${network}:${address}`, address, direction: 'in', oldest, take: takeIncoming })) incoming = true
      }
      const outgoing = await read({ name: `out:${network}:${config.payoutAddress}`, address: config.payoutAddress, direction: 'out', oldest: await payouts.oldestWaiting(), take: takeOutgoing })
      // Without this the page would only say "Waiting for your payment" to somebody who has paid.
      if (incoming || outgoing) throw new Error('A payment is there, but the nodes cannot confirm it yet')
      state.lastOk = now()
      state.error = null
    } catch (error) {
      state.error = error.message
      console.error('Could not read the chain, trying again soon:', error.message)
    }
    handling ??= invoices.handle(onPaid).catch((error) => console.error('Could not run onPaid:', error.message)).finally(() => { handling = null })
    // Slow code of the shop goes on by itself. It must not stop the search for the next payments.
    let timer
    await Promise.race([handling, new Promise((resolve) => { timer = setTimeout(resolve, handleWait) })])
    clearTimeout(timer)
  }

  return {
    state,
    /** Asks the nodes before the owner gives a transfer to an invoice. The list alone is no proof. */
    async confirm(txid) {
      const money = await invoices.received(txid)
      if (!money) throw new TypeError('This payment is not in the list any more.')
      const verdict = await chain.verify({ txid, to: money.to, units: money.units })
      if (verdict.ok) return
      if (TRY_AGAIN.has(verdict.reason)) throw new TypeError('TRON could not confirm this payment now. Nothing was changed. Try again in a minute.')
      throw new TypeError(`This is not a real payment of this amount. The nodes say: ${verdict.reason}. Do not deliver for it.`)
    },
    /** Safe to call as often as you like: one scan at a time, with a pause between them. */
    check({ force = false } = {}) {
      if (running) return running
      if (!force && Date.now() - startedAt < minGap) return Promise.resolve()
      startedAt = Date.now()
      running = scan().finally(() => { running = null })
      return running
    },
    start(every = 20_000) {
      const timer = setInterval(() => this.check(), every)
      this.check()
      return () => clearInterval(timer)
    },
  }
}
