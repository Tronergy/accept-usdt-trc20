import { randomBytes } from 'node:crypto'
import { isTronAddress } from './address.js'

const NETWORKS = {
  mainnet: {
    usdt: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
    index: 'https://api.trongrid.io',
    nodes: ['https://tron-rpc.publicnode.com', 'https://api.trongrid.io'],
    explorer: 'https://tronscan.org/#/transaction/',
  },
  nile: {
    usdt: 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf',
    index: 'https://nile.trongrid.io',
    nodes: ['https://nile.trongrid.io'],
    explorer: 'https://nile.tronscan.org/#/transaction/',
  },
}

/** USDT sent to its own contract is lost. People copy this address by mistake, because it is named USDT. */
export const isUsdtContract = (address) => Object.values(NETWORKS).some(({ usdt }) => usdt === address)

export function readConfig(env = process.env) {
  const network = env.TRON_NETWORK?.trim() || 'mainnet'
  if (!NETWORKS[network]) throw new Error(`TRON_NETWORK must be mainnet or nile, not "${network}".`)

  // Without a receiving address the app runs as a demo: no node is asked and no real address is shown.
  const receiveAddress = env.RECEIVE_ADDRESS?.trim() || null
  const demo = receiveAddress === null
  // A lost secret must not turn a real shop into a demo, where everybody can simulate a payment.
  const real = ['API_TOKEN', 'DATABASE_URL', 'PAYOUT_ADDRESS', 'TRONGRID_API_KEY'].filter((name) => env[name]?.trim())
  if (demo && real.length > 0) throw new Error(`RECEIVE_ADDRESS is missing, but ${real.join(' and ')} is set. Set RECEIVE_ADDRESS to take real payments, or remove the others to see the demo.`)
  if (!demo && !isTronAddress(receiveAddress)) throw new Error('RECEIVE_ADDRESS is not a valid TRON address. Copy it again from your wallet.')

  const payoutAddress = env.PAYOUT_ADDRESS?.trim() || receiveAddress
  if (!demo && !isTronAddress(payoutAddress)) throw new Error('PAYOUT_ADDRESS is not a valid TRON address. Copy it again from your wallet.')

  if (isUsdtContract(receiveAddress) || isUsdtContract(payoutAddress)) throw new Error('This is the address of the USDT contract, not of your wallet. Copy the address for receiving from your wallet.')

  const adminPassword = env.ADMIN_PASSWORD || null
  if (adminPassword && adminPassword.length < 12) throw new Error('ADMIN_PASSWORD needs at least 12 characters.')
  const apiToken = env.API_TOKEN || null
  if (apiToken && apiToken.length < 24) throw new Error('API_TOKEN needs at least 24 characters.')

  const feeProvider = env.FEE_PROVIDER?.trim() || 'tronergy'
  if (!['tronergy', 'none'].includes(feeProvider)) throw new Error('FEE_PROVIDER must be tronergy or none.')

  return {
    ...NETWORKS[network],
    network,
    demo,
    receiveAddress: receiveAddress ?? 'DEMO-DO-NOT-SEND-MONEY-HERE',
    payoutAddress: payoutAddress ?? 'DEMO-DO-NOT-SEND-MONEY-HERE',
    shopName: env.SHOP_NAME?.trim() || 'My shop',
    adminPassword: adminPassword ?? randomBytes(9).toString('base64url'),
    adminPasswordIsTemporary: !adminPassword,
    apiToken,
    tronGridKey: env.TRONGRID_API_KEY?.trim() || null,
    databaseUrl: env.DATABASE_URL?.trim() || null,
    dataDir: env.DATA_DIR?.trim() || './data',
    feeProvider: demo || network !== 'mainnet' ? 'none' : feeProvider,
    port: Number(env.PORT) || 3000,
  }
}
