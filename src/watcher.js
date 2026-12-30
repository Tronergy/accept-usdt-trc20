// Finds payments on the chain. The TronGrid list proposes a transfer, chain.verify() asks the nodes, and only
// a final transfer of the exact amount is saved. When something is unclear, nothing is saved and it is read again.

const OVERLAP = 6 * 3_600_000
const DUST = 10_000n
/** One failed read is normal. People only hear about it when it lasts. */
const TROUBLE_AFTER = 60_000
const TRY_AGAIN = new Set(['not_found', 'not_final', 'node_unavailable'])

export function createWatcher({ db, chain, invoices, payouts, config, onPaid, minGap = 5_000, now = Date.now }) {
  const readCursor = async (name) => {
    const [row] = await db.query('select at from cursors where name = $1', [name])
    return row ? Number(row.at) : null
  }
  const saveCursor = (name, at) =>
    db.query('insert into cursors (name, at) values ($1, $2) on conflict (name) do update set at = greatest(cursors.at, excluded.at)', [name, at])

  /** Gives each new transfer to `take`, oldest first. The cursor stops before the first one that is not clear yet. */
  async function read({ name, address, direction, oldest, take }) {
    if (oldest === null) return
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
      if (complete || last === undefined || last <= since) return
      since = last
    }
  }

  async function takeIncoming(transfer) {
    if (await invoices.isKnown(transfer.txid)) return true
    const invoice = await invoices.waitingFor(transfer)
    if (!invoice) {
      await invoices.keepUnmatched({ ...transfer, note: 'No invoice waits for this amount.' })
      return true
    }
    const verdict = await chain.verify({ txid: transfer.txid, to: config.receiveAddress, units: transfer.units })
    if (verdict.ok) {
      await invoices.settle({ invoiceId: invoice.id, ...transfer })
      return true
    }
    if (TRY_AGAIN.has(verdict.reason)) return false
    await invoices.keepUnmatched({ ...transfer, note: `The nodes did not confirm this payment: ${verdict.reason}.` })
    return true
  }

  async function takeOutgoing(transfer) {
    if (await payouts.isKnown(transfer.txid, transfer.to)) return true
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

  async function scan() {
    try {
      const network = config.network
      await read({ name: `in:${network}:${config.receiveAddress}`, address: config.receiveAddress, direction: 'in', oldest: await invoices.oldestWaiting(), take: takeIncoming })
      await read({ name: `out:${network}:${config.payoutAddress}`, address: config.payoutAddress, direction: 'out', oldest: await payouts.oldestWaiting(), take: takeOutgoing })
      state.lastOk = now()
      state.error = null
    } catch (error) {
      state.error = error.message
      console.error('Could not read the chain, trying again soon:', error.message)
    }
    await invoices.handle(onPaid).catch((error) => console.error('Could not run onPaid:', error.message))
  }

  return {
    state,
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
