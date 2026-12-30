// Measured on mainnet in December 2026: a USDT transfer uses 64,285 energy when the recipient holds USDT
// and 130,285 when it holds none. The price of energy is read live, because the network can change it.
const ENERGY = { holds: 64_285, empty: 130_285 }

export function createFees({ chain, provider, demo }) {
  const cache = new Map()
  const cached = async (key, ms, read) => {
    const hit = cache.get(key)
    if (hit && hit.until > Date.now()) return hit.value
    const value = await read()
    if (cache.size > 5_000) cache.clear()
    cache.set(key, { value, until: Date.now() + ms })
    return value
  }

  return {
    /** What one USDT transfer to `to` costs its sender. A part that could not be read is null, never a guess. */
    async forTransfer({ to }) {
      if (demo) return { recipientHoldsUsdt: true, energy: ENERGY.holds, burnTrx: '6.4285', rent: null }
      const holds = await cached(`holds:${to}`, 60_000, async () => (await chain.balance(to)) > 0n).catch(() => null)
      if (holds === null) return { recipientHoldsUsdt: null, energy: null, burnTrx: null, rent: null }
      const energy = holds ? ENERGY.holds : ENERGY.empty
      const [sun, rent] = await Promise.all([
        cached('energyPrice', 10 * 60_000, () => chain.energyPrice()).catch(() => null),
        provider ? cached(`rent:${holds}`, 60_000, () => provider.price({ recipientHoldsUsdt: holds })).catch(() => null) : null,
      ])
      return {
        recipientHoldsUsdt: holds,
        energy,
        burnTrx: sun === null ? null : trx(energy * sun),
        rent: rent && { provider: provider.name, trx: rent.trx, quotedAt: rent.quotedAt },
      }
    },
  }
}

const trx = (sun) => (sun / 1_000_000).toFixed(6).replace(/\.?0+$/, '')
