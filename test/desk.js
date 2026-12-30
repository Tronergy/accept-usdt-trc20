import { after } from 'node:test'
import { readConfig } from '../src/config.js'
import { openDatabase } from '../src/db.js'
import { setUp } from '../src/setup.js'
import { createFakeTron } from './fake-tron.js'

export const SHOP = 'TBkeDcexBphUUSU6y4DnZsY4MpdeKJnTJN'
export const CUSTOMER = 'THEoo4gXfWMjuNyn8w8TMV1JvviFQxg45N'
export const API_TOKEN = 'a'.repeat(24)

/** The app with real settings, a fake TRON and a database in memory. Give `share` to start a second app on the database of the first. */
export async function openDesk({ onPaid = () => {}, tron = createFakeTron(), env = {}, share, handleWait } = {}) {
  const config = readConfig({ RECEIVE_ADDRESS: SHOP, ADMIN_PASSWORD: 'correct horse battery', API_TOKEN, FEE_PROVIDER: 'none', ...env })
  const db = share?.db ?? await openDatabase({ demo: true })
  if (!share) after(() => db.close())
  const made = await setUp(config, { chain: tron.chain, onPaid, minGap: 0, db, handleWait })
  const call = (path, body, headers = {}) => made.app.request(path, body === undefined ? { headers } : { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } })
  return { ...made, tron, call, scan: () => made.watcher.check({ force: true }), pay: (units, options, more = {}) => tron.add([{ from: CUSTOMER, to: SHOP, units, ...more }], options) }
}
