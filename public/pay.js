import { $, api, copyButton, el, feeText, showAmount, showQr, time } from './common.js'

const id = location.pathname.split('/').pop()
const TEXT = {
  open: 'Waiting for your payment. Confirmation takes about a minute.',
  paid: 'Paid. Thank you.',
  expired: 'If you already paid, do not pay again. We’ll keep looking for your payment, and the shop can find it too. If you did not pay, ask the shop for a new invoice.',
}
const HEADINGS = {
  open: ['Pay with USDT', 'on TRON (TRC-20)'],
  paid: ['Paid.', 'Thank you.'],
  expired: ['Invoice', 'ended'],
}
let drawn = null

function showStatus(message) {
  if ($('status').textContent !== message) $('status').textContent = message
}

function draw({ invoice, shopName, demo, network, payTo, fee, feeProvider, explorer, chainProblem }) {
  document.title = `${invoice.title} · ${shopName}`
  $('demo').hidden = !demo && network !== 'nile'
  if (!demo && network === 'nile') $('demo').textContent = 'Nile test network. Test USDT only.'
  $('shop').textContent = shopName
  if (drawn !== invoice.status) {
    const [first, second] = HEADINGS[invoice.status]
    $('title').replaceChildren(first, ' ', el('span', { textContent: second }))
    $('item').textContent = invoice.title
  }
  $('status').classList.toggle('sr-only', invoice.status === 'paid')
  showStatus(invoice.status !== 'paid' && chainProblem
    ? 'We can’t check TRON right now. If you paid, do not pay again. We’ll keep checking.'
    : TEXT[invoice.status])
  $('expiry').hidden = $('fee').hidden = invoice.status !== 'open'
  $('demo-pay').hidden = !demo || invoice.status !== 'open'
  $('open').hidden = invoice.status !== 'open'
  $('paid').hidden = invoice.status !== 'paid'
  if (invoice.status === 'open' && drawn !== 'open') {
    showAmount($('amount'), invoice.amount)
    $('copy-amount').replaceChildren(copyButton(invoice.amount, 'Copy amount'))
    $('address').textContent = payTo.address
    $('copy-address').replaceChildren(copyButton(payTo.address, 'Copy address'))
    showQr($('qr'), payTo.qr, payTo.address)
    $('until').dateTime = new Date(invoice.expiresAt).toISOString()
    $('until').textContent = time(invoice.expiresAt)
    $('fee-form').hidden = !feeProvider
  }
  if (invoice.status === 'open') $('fee-text').textContent = feeText(fee, feeProvider)
  if (invoice.status === 'paid') {
    $('receipt-shop').textContent = shopName
    showAmount($('received'), invoice.amount)
    $('tx').textContent = invoice.paidTx
    if (explorer) $('tx').href = explorer
  }
  drawn = invoice.status
}

async function refresh() {
  let wait = 5000
  try {
    draw(await api(`/api/pay/${encodeURIComponent(id)}`))
    if (drawn === 'paid') return
    if (drawn === 'expired') wait = 30_000
  } catch (error) {
    showStatus(error.status === 404 ? error.message : 'No connection to the shop. If you paid, do not pay again. Trying again.')
    $('open').hidden = $('expiry').hidden = $('fee').hidden = $('demo-pay').hidden = true
    if (!drawn) $('title').textContent = 'Shop offline'
    if (error.status === 404) {
      $('item').textContent = ''
      $('title').textContent = 'Invoice not found'
      return
    }
    wait = 10_000
  }
  setTimeout(refresh, wait)
}

$('demo-pay').onclick = async () => {
  $('demo-pay').disabled = true
  try {
    await api(`/api/demo/pay/${encodeURIComponent(id)}`, {})
  } catch (error) {
    $('status').textContent = error.message
    $('demo-pay').disabled = false
  }
}

$('from').oninput = () => {
  $('fee-error').textContent = ''
  $('fee-link').replaceChildren()
}

$('fee-form').onsubmit = async (event) => {
  event.preventDefault()
  $('fee-error').textContent = ''
  $('fee-link').replaceChildren()
  const from = $('from').value.trim()
  try {
    const { link } = await api(`/api/pay/${encodeURIComponent(id)}/fee-link?from=${encodeURIComponent(from)}`)
    if (from !== $('from').value.trim()) return
    $('fee-link').append(
      el('a', { href: link, target: '_blank', rel: 'noopener', textContent: 'Open the energy order' }),
      ' First buy the energy, wait until it has arrived, then send the USDT within 50 minutes.',
    )
  } catch (error) {
    if (from === $('from').value.trim()) $('fee-error').textContent = error.message
  }
}

refresh()
