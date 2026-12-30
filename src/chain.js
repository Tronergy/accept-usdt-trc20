// Everything that is read from TRON. Read-only: this file cannot sign or send anything.
import { verifyPayment } from 'tron-tx-verdict'
import { toArgument } from './address.js'

const PAGE = 200
const MAX_PAGES = 20

/** Without a key TronGrid refuses calls that come quickly one after another. */
const PAUSE_WITHOUT_KEY = 1_100

export function createChain({ index, nodes, usdt, tronGridKey, pause = PAUSE_WITHOUT_KEY }, fetchImpl = fetch) {
  let lastTurn = Promise.resolve()
  const request = async (url, init = {}) => {
    const headers = { ...init.headers }
    if (new URL(url).hostname.endsWith('trongrid.io')) {
      if (tronGridKey) headers['TRON-PRO-API-KEY'] = tronGridKey
      else {
        const turn = lastTurn
        lastTurn = turn.then(() => new Promise((resolve) => setTimeout(resolve, pause)))
        await turn
      }
    }
    return fetchImpl(url, { ...init, headers, signal: AbortSignal.timeout(15_000) })
  }

  const post = async (path, body) => {
    let last
    for (const node of nodes) {
      try {
        const response = await request(node + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!response.ok) throw new Error(`${node} answered HTTP ${response.status}`)
        return await response.json()
      } catch (error) {
        last = error
      }
    }
    throw last
  }

  return {
    /**
     * Confirmed USDT transfers of one address, oldest first, one entry for each transaction.
     * More than one row can be several transfers in one transaction, or a page that TronGrid gave twice.
     * `complete` is false when there was more to read. This list only proposes payments: verify() decides.
     */
    async transfers({ address, direction, since }) {
      const found = new Map()
      let fingerprint = null
      for (let page = 0; page < MAX_PAGES; page++) {
        const query = new URLSearchParams({
          [direction === 'in' ? 'only_to' : 'only_from']: 'true',
          only_confirmed: 'true',
          contract_address: usdt,
          order_by: 'block_timestamp,asc',
          min_timestamp: String(since),
          limit: String(PAGE),
        })
        if (fingerprint) query.set('fingerprint', fingerprint)
        const response = await request(`${index}/v1/accounts/${address}/transactions/trc20?${query}`)
        if (!response.ok) throw new Error(`TronGrid answered HTTP ${response.status}`)
        const body = await response.json()
        if (!Array.isArray(body.data)) throw new Error('TronGrid gave an answer without data')
        for (const item of body.data) {
          if (item.type !== 'Transfer' || item.token_info?.address !== usdt) continue
          const key = direction === 'in' ? item.transaction_id : `${item.transaction_id}:${item.to}`
          const known = found.get(key)
          if (known) {
            known.units += BigInt(item.value)
            known.rows += 1
          }
          else found.set(key, { txid: item.transaction_id, from: item.from, to: item.to, units: BigInt(item.value), at: item.block_timestamp, rows: 1 })
        }
        fingerprint = body.meta?.fingerprint
        if (!fingerprint) return { transfers: [...found.values()], complete: true }
      }
      return { transfers: [...found.values()], complete: false }
    },

    /** Asks every node whether this transaction is final and moved exactly this amount. */
    verify: ({ txid, to, from, units }) => verifyPayment({ nodes, txid, token: usdt, to, from, amount: units, fetch: request }),

    /** Units of USDT that the address holds now. */
    async balance(address) {
      const answer = await post('/wallet/triggerconstantcontract', {
        owner_address: address,
        contract_address: usdt,
        function_selector: 'balanceOf(address)',
        parameter: toArgument(address),
        visible: true,
      })
      const hex = answer.constant_result?.[0]
      if (!answer.result?.result || !/^[0-9a-f]{64}$/i.test(hex ?? '')) throw new Error('The node could not read the USDT balance')
      return BigInt(`0x${hex}`)
    },

    /** What one unit of energy burns now, in sun (millionths of a TRX). */
    async energyPrice() {
      const { chainParameter } = await post('/wallet/getchainparameters', {})
      const price = chainParameter?.find((entry) => entry.key === 'getEnergyFee')?.value
      if (!Number.isSafeInteger(price) || price <= 0) throw new Error('The node did not give the energy price')
      return price
    },
  }
}
