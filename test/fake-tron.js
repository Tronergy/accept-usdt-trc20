// A fake TRON for the tests: a TronGrid list and any number of nodes, with real transaction bytes and event logs.
// It goes through the real chain.js and tron-tx-verdict. Nothing reaches the network.
import { createHash } from 'node:crypto'
import { toArgument } from '../src/address.js'
import { createChain } from '../src/chain.js'

export const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
export const FAKE_USDT = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'
const TRANSFER = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
const word = (value) => value.toString(16).padStart(64, '0')

export function createFakeTron({ nodes = ['https://one.test', 'https://two.test'] } = {}) {
  let made = 0
  const tron = {
    all: [], down: new Set(), lagging: new Set(), repeat: false, contract: null,
    /** moves: [{ from, to, units, token }]. listed: false hides it from TronGrid. final: false keeps it out of the solid blocks. */
    add(moves, { at = Date.now(), failed = false, final = true, listed = true } = {}) {
      made += 1
      const raw = `0a04${made.toString(16).padStart(8, '0')}5a02081f`
      const txid = createHash('sha256').update(Buffer.from(raw, 'hex')).digest('hex')
      const transaction = { txid, raw, at, failed, final, listed, moves: moves.map((move) => ({ token: USDT, ...move })) }
      tron.all.push(transaction)
      return transaction
    },
    async fetch(url, init) {
      const { hostname, pathname, searchParams } = new URL(url)
      if (tron.down.has(hostname)) return json({}, 503)
      if (hostname === 'index.test') {
        const address = pathname.split('/')[3]
        const side = searchParams.get('only_to') ? 'to' : 'from'
        const rows = tron.all.filter((item) => item.listed && item.final && item.at >= Number(searchParams.get('min_timestamp'))).sort((a, b) => a.at - b.at)
          .flatMap((item) => item.moves.filter((move) => move[side] === address)
            .map((move) => ({ transaction_id: item.txid, from: move.from, to: move.to, value: String(move.units), type: 'Transfer', block_timestamp: item.at, token_info: { address: move.token, symbol: 'USDT' } })))
        const page = Number(searchParams.get('fingerprint') ?? 0)
        return json({ data: rows, meta: tron.repeat && page === 0 ? { fingerprint: '1' } : {} })
      }
      const body = JSON.parse(init.body)
      const item = tron.all.find((entry) => entry.txid === body.value)
      const seen = item && !tron.lagging.has(hostname) && (item.final || !pathname.startsWith('/walletsolidity'))
      if (pathname.endsWith('/getblock')) return json({ blockID: (1000).toString(16).padStart(16, '0') + '0'.repeat(48), block_header: { raw_data: { number: 1000, timestamp: 1, parentHash: 'ab' } } })
      if (pathname.endsWith('/gettransactionbyid')) return json(seen ? { txID: item.txid, raw_data_hex: item.raw, ret: [{ contractRet: item.failed ? 'REVERT' : 'SUCCESS' }] } : {})
      if (pathname.endsWith('/gettransactioninfobyid')) {
        return json(seen ? {
          id: item.txid, blockNumber: 900, receipt: { result: item.failed ? 'REVERT' : 'SUCCESS' }, ...(item.failed ? { result: 'FAILED' } : {}),
          log: item.moves.map((move) => ({ address: toArgument(move.token).slice(-40), topics: [TRANSFER, toArgument(move.from), toArgument(move.to)], data: word(BigInt(move.units)) })),
        } : {})
      }
      return json({ Error: 'unknown call' })
    },
  }
  tron.chain = createChain({ index: 'https://index.test', nodes, usdt: USDT, tronGridKey: 'x' }, tron.fetch)
  return tron
}
