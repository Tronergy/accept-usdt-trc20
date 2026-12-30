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

/** Puts all parts together. The tests use it with their own chain. */
export async function setUp(config, { chain, onPaid = config.demo ? onPaidInDemo : realOnPaid, minGap, handleWait, db: givenDb } = {}) {
  const demoChain = config.demo ? createDemoChain() : null
  const db = givenDb ?? await openDatabase(config)
  const invoices = createInvoices({ db })
  const payouts = createPayouts({ db, ownAddress: config.payoutAddress })
  const usedChain = chain ?? demoChain ?? createChain(config)
  const watcher = createWatcher({ db, chain: usedChain, invoices, payouts, config, onPaid, minGap, handleWait })
  const provider = feeProvider(config.feeProvider)
  const fees = createFees({ chain: usedChain, provider, demo: config.demo })
  return { db, invoices, payouts, watcher, app: createApp({ config, invoices, payouts, watcher, fees, provider, demoChain }) }
}
