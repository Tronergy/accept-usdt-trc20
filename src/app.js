import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { csrf } from 'hono/csrf'
import { bodyLimit } from 'hono/body-limit'
import { secureHeaders } from 'hono/secure-headers'
import QRCode from 'qrcode'
import { isTronAddress } from './address.js'
import { parseUsdt } from './money.js'
import { createSessions, sameSecret } from './session.js'

const file = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8')
const ASSETS = new Map([
  ['admin.js', ['admin.js', 'text/javascript; charset=utf-8']],
  ['pay.js', ['pay.js', 'text/javascript; charset=utf-8']],
  ['common.js', ['common.js', 'text/javascript; charset=utf-8']],
  ['style.css', ['style.css', 'text/css; charset=utf-8']],
  ['archivo-w62-latin.woff2', ['fonts/archivo-w62-latin.woff2', 'font/woff2']],
  ['archivo-w100-latin.woff2', ['fonts/archivo-w100-latin.woff2', 'font/woff2']],
  ['martian-mono-w100-latin.woff2', ['fonts/martian-mono-w100-latin.woff2', 'font/woff2']],
])

export function createApp({ config, invoices, payouts, watcher, fees, provider, demoChain = null }) {
  const app = new Hono()
  const sessions = createSessions(config.adminPassword)
  const qr = (text) => QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })

  app.use(secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'self'"], fontSrc: ["'self'"], imgSrc: ["'self'", 'data:'], objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'self'"] },
    referrerPolicy: 'no-referrer',
  }))
  app.use('/api/*', bodyLimit({ maxSize: 100_000 }))
  app.use('/api/*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
  })
  app.onError((error, c) => {
    if (error instanceof TypeError) return c.json({ error: error.message }, 400)
    if (typeof error.getResponse === 'function') return error.getResponse()
    console.error(error)
    return c.json({ error: 'Something went wrong. Nothing was changed.' }, 500)
  })

  app.get('/', (c) => c.html(file('admin.html')))
  app.get('/pay/:id', (c) => c.html(file('pay.html')))
  app.get('/assets/:name', (c) => {
    const asset = ASSETS.get(c.req.param('name'))
    if (!asset) return c.notFound()
    const [path, type] = asset
    return c.body(readFileSync(new URL(`../public/${path}`, import.meta.url)), 200, { 'Content-Type': type })
  })
  app.get('/health', (c) => c.json({ ok: true, demo: config.demo, lastCheck: watcher.state.lastOk, problem: watcher.state.error }))

  // For the customer. The invoice ID is 128 random bits, so only people with the link can open it.
  const publicInvoice = async (id) => {
    const invoice = await invoices.get(id)
    if (!invoice) return null
    const { title, price, amount, payTo, expiresAt, status, paidTx, paidAt, late } = invoice
    return { id, title, price, amount, payTo, expiresAt, status, paidTx, paidAt, late }
  }
  app.get('/api/pay/:id', async (c) => {
    const id = c.req.param('id')
    let invoice = await publicInvoice(id)
    if (!invoice) return c.json({ error: 'This invoice does not exist. Check the link.' }, 404)
    // Hosts that let the app sleep between visits have no timer, so an open page also asks for a check.
    // Also after the end: a payment from the last minute becomes final only then.
    if (invoice.status !== 'paid') watcher.check()
    const open = invoice.status === 'open'
    return c.json({
      invoice,
      shopName: config.shopName,
      demo: config.demo,
      network: config.network,
      explorer: invoice.paidTx && !config.demo ? config.explorer + invoice.paidTx : null,
      payTo: open ? { address: invoice.payTo, qr: await qr(invoice.payTo) } : null,
      fee: open ? await fees.forTransfer({ to: invoice.payTo }) : null,
      feeProvider: provider?.name ?? null,
      chainProblem: watcher.state.trouble !== null,
    })
  })
  app.get('/api/pay/:id/fee-link', async (c) => {
    const from = c.req.query('from')?.trim()
    if (!provider) return c.json({ error: 'No energy seller is set.' }, 404)
    const invoice = await publicInvoice(c.req.param('id'))
    if (invoice?.status !== 'open') return c.json({ error: 'This invoice is not open.' }, 409)
    if (!isTronAddress(from)) return c.json({ error: 'This is not a valid TRON address.' }, 400)
    if (from === invoice.payTo) return c.json({ error: 'This is the address of the shop. Write the address of your own wallet.' }, 400)
    return c.json({ link: provider.orderLink({ from, to: invoice.payTo }) })
  })

  // For your own code: creates an invoice from another program. Off until API_TOKEN is set.
  app.post('/api/invoices', async (c) => {
    if (!config.apiToken) return c.json({ error: 'Set API_TOKEN to use this.' }, 404)
    if (!sameSecret(c.req.header('authorization') ?? '', `Bearer ${config.apiToken}`)) return c.json({ error: 'Wrong token.' }, 401)
    const invoice = await invoices.create(await readBody(c))
    return c.json({ invoice, payPath: `/pay/${invoice.id}` }, 201)
  })

  // For the owner.
  const guarded = new Hono()
  let failures = []
  guarded.use(csrf())
  guarded.post('/login', async (c) => {
    failures = failures.filter((time) => time > Date.now() - 60_000)
    if (failures.length >= 10) return c.json({ error: 'Too many attempts. Wait one minute.' }, 429)
    // Counted before the password is read: otherwise many requests at the same moment all pass the line above.
    const attempt = Date.now()
    failures.push(attempt)
    const { password } = await readBody(c)
    if (typeof password !== 'string' || !sameSecret(password, config.adminPassword)) return c.json({ error: 'Wrong password.' }, 401)
    failures.splice(failures.indexOf(attempt), 1)
    const secure = new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https'
    setCookie(c, 'session', sessions.issue(), { httpOnly: true, sameSite: 'Lax', secure, path: '/', maxAge: sessions.seconds })
    return c.json({ ok: true })
  })
  guarded.use(async (c, next) => {
    if (!sessions.accepts(getCookie(c, 'session'))) return c.json({ error: 'Sign in first.' }, 401)
    await next()
  })
  guarded.post('/logout', (c) => {
    deleteCookie(c, 'session', { path: '/' })
    return c.json({ ok: true })
  })
  guarded.get('/overview', async (c) => {
    watcher.check()
    return c.json({
      shopName: config.shopName,
      demo: config.demo,
      network: config.network,
      explorer: config.demo ? null : config.explorer,
      receiveAddress: config.receiveAddress,
      payoutAddress: config.payoutAddress,
      temporaryPassword: config.adminPasswordIsTemporary,
      localDatabase: config.databaseUrl === null,
      lastCheck: watcher.state.lastOk,
      chainProblem: watcher.state.trouble,
      invoices: await invoices.list(),
      unmatched: await invoices.unmatched(),
      payouts: await payouts.list(),
    })
  })
  guarded.post('/invoices', async (c) => c.json({ invoice: await invoices.create(await readBody(c)) }, 201))
  guarded.post('/unmatched/assign', async (c) => {
    const { txid, invoiceId } = await readBody(c)
    await watcher.confirm(String(txid))
    await invoices.assign({ txid: String(txid), invoiceId: String(invoiceId) })
    watcher.check({ force: true })
    return c.json({ ok: true })
  })
  guarded.post('/unmatched/close', async (c) => {
    await invoices.close(String((await readBody(c)).txid))
    return c.json({ ok: true })
  })
  guarded.post('/payouts', async (c) => {
    const result = await payouts.add((await readBody(c)).list)
    return c.json(result, result.errors.length > 0 ? 400 : 201)
  })
  guarded.get('/payouts/:id', async (c) => {
    const payout = await payouts.get(c.req.param('id'))
    if (!payout) return c.json({ error: 'This payment does not exist.' }, 404)
    const toPay = payout.status === 'to_pay'
    return c.json({
      payout,
      from: config.payoutAddress,
      qr: toPay ? await qr(payout.address) : null,
      fee: toPay ? await fees.forTransfer({ to: payout.address }) : null,
      feeProvider: provider?.name ?? null,
      feeLink: toPay && provider ? provider.orderLink({ from: config.payoutAddress, to: payout.address }) : null,
    })
  })
  guarded.post('/payouts/:id/sent', async (c) => {
    await payouts.markSent(c.req.param('id'))
    watcher.check({ force: true })
    return c.json({ ok: true })
  })
  guarded.post('/payouts/:id/not-sent', async (c) => {
    await payouts.unmarkSent(c.req.param('id'))
    return c.json({ ok: true })
  })
  guarded.post('/payouts/:id/cancel', async (c) =>
    (await payouts.cancel(c.req.param('id'))) ? c.json({ ok: true }) : c.json({ error: 'Only a payment that was not sent can be cancelled.' }, 409))

  if (demoChain) {
    app.post('/api/demo/pay/:id', csrf(), async (c) => {
      const invoice = await publicInvoice(c.req.param('id'))
      if (invoice?.status !== 'open') return c.json({ error: 'This invoice is not open.' }, 409)
      demoChain.add({ txid: randomBytes(32).toString('hex'), to: invoice.payTo, units: parseUsdt(invoice.amount) })
      await watcher.check({ force: true })
      return c.json({ ok: true })
    })
    guarded.post('/demo/payouts/:id', async (c) => {
      const payout = await payouts.get(c.req.param('id'))
      if (!payout || payout.paidTx) return c.json({ error: 'This payment is not open.' }, 409)
      demoChain.add({ txid: randomBytes(32).toString('hex'), from: config.payoutAddress, to: payout.address, units: parseUsdt(payout.amount) })
      await watcher.check({ force: true })
      return c.json({ ok: true })
    })
  }

  app.route('/api/admin', guarded)
  return app
}

async function readBody(c) {
  let body
  try {
    body = await c.req.json()
  } catch {
    throw new TypeError('The request needs a JSON body.')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new TypeError('The request needs a JSON object.')
  return body
}
