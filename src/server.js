import { existsSync } from 'node:fs'
import { serve } from '@hono/node-server'
import { readConfig } from './config.js'
import { setUp } from './setup.js'

if (existsSync('.env')) process.loadEnvFile('.env')
const config = readConfig()
const { app, db, watcher } = await setUp(config)

const server = serve({ fetch: app.fetch, port: config.port }, () => {
  console.log(`Open http://localhost:${config.port}`)
  if (config.demo) console.log('DEMO: no real money. Set RECEIVE_ADDRESS to your own TRON address to accept USDT.')
  if (config.adminPasswordIsTemporary) console.log(`Password for this run: ${config.adminPassword}   (set ADMIN_PASSWORD to keep one)`)
  if (!config.demo && !config.databaseUrl) console.log(`Data is in the folder ${config.dataDir}. If your host deletes files on each deploy, set DATABASE_URL.`)
})
const stopWatching = watcher.start()

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    stopWatching()
    server.close()
    db.close().finally(() => process.exit(0))
  })
}
