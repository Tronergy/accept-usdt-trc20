// A chain in memory for the demo and the tests. It has the same functions as chain.js and never uses the network.

export function createDemoChain() {
  const all = []
  return {
    all,
    add: (transfer) => all.push({ from: 'DEMO-CUSTOMER', at: Date.now(), ...transfer }),
    transfers: async ({ address, direction, since }) => ({
      transfers: all.filter((item) => item[direction === 'in' ? 'to' : 'from'] === address && item.at >= since).sort((a, b) => a.at - b.at),
      complete: true,
    }),
    verify: async ({ txid, to, units }) => {
      const match = all.find((item) => item.txid === txid && item.to === to)
      return match ? { ok: match.units === units, reason: match.units === units ? 'ok' : 'too_little' } : { ok: false, reason: 'not_found' }
    },
    balance: async () => 1n,
    energyPrice: async () => 100,
  }
}
