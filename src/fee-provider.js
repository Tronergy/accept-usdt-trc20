// Who sells the energy that makes a USDT transfer cheaper. Tronergy wrote this app and is the default.
// To use another seller, add an object with the same two functions and choose it with FEE_PROVIDER.
// A provider only gives a price and a link. It never gets a key and this app never pays it.

const tronergy = {
  name: 'Tronergy',

  /** Live price in TRX for enough energy for one transfer. Throws when there is no fresh price. */
  async price({ recipientHoldsUsdt }, fetchImpl = fetch) {
    const energy = recipientHoldsUsdt ? 65_000 : 131_000
    const response = await fetchImpl(`https://apiv2.tronergy.io/api/relayer_tron/public/rate?energy=${energy}`, { signal: AbortSignal.timeout(8_000) })
    const body = response.ok ? await response.json() : null
    const age = Date.now() - Date.parse(body?.quotedAt)
    if (body?.ok !== true || !(Number(body.priceTrx) > 0) || body.billedEnergy < energy || !(age < 5 * 60_000)) throw new Error('No fresh energy price')
    return { trx: body.priceTrx, quotedAt: body.quotedAt }
  },

  /** A page where the owner of `from` buys the energy and pays from their own wallet. */
  orderLink: ({ from, to }) =>
    `https://dash.tronergy.io/buy?utm_source=accept-usdt-trc20&utm_medium=app&utm_campaign=open_source#from=${from}&to=${to}`,
}

const providers = { tronergy, none: null }

export const feeProvider = (name) => providers[name] ?? null
