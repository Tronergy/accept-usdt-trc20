import { createApp } from './app.js'
import { createChain } from './chain.js'
import { openDatabase } from './db.js'
import { createDemoChain } from './demo-chain.js'
import { feeProvider } from './fee-provider.js'
import { createFees } from './fees.js'
import { createInvoices } from './invoices.js'
import { onPaid as realOnPaid, onPaidInDemo } from './on-paid.js'
import { createPayouts } from './payouts.js'
import { createWatcher } from './watcher.js'

/** Older versions did not save the network and the address. Their rows belong to the settings of now. */
async function adoptOldRows(db, { network, receiveAddress }) {
  await db.query('update invoices set network = $1, pay_to = $2 where network is null', [network, receiveAddress])
  await db.query('update received set network = $1, to_address = $2 where network is null', [network, receiveAddress])
  await db.query('update payouts set network = $1 where network is null', [network])
}

/** Puts all parts together. The tests use it with their own chain. */
export async function setUp(config, { chain, onPaid = config.demo ? onPaidInDemo : realOnPaid, minGap, handleWait, db: givenDb } = {}) {
  const demoChain = config.demo ? createDemoChain() : null
  const db = givenDb ?? await openDatabase(config)
  await adoptOldRows(db, config)
  const invoices = createInvoices({ db, network: config.network, receiveAddress: config.receiveAddress })
  const payouts = createPayouts({ db, ownAddress: config.payoutAddress, network: config.network })
  const usedChain = chain ?? demoChain ?? createChain(config)
  const watcher = createWatcher({ db, chain: usedChain, invoices, payouts, config, onPaid, minGap, handleWait })
  const provider = feeProvider(config.feeProvider)
  const fees = createFees({ chain: usedChain, provider, demo: config.demo })
  return { db, invoices, payouts, watcher, app: createApp({ config, invoices, payouts, watcher, fees, provider, demoChain }) }
}
