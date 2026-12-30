import { $, api, copyButton, el, feeText, showQr, time } from './common.js'

const id = location.pathname.split('/').pop()
const TEXT = {
  open: 'Waiting for your payment. After you send it, it takes about a minute until it is final.',
  paid: 'Paid. Thank you.',
  expired: 'This invoice has ended. Do not pay it. Ask the shop for a new one. If you paid already, write to the shop.',
}
let drawn = null

function draw({ invoice, shopName, demo, payTo, fee, feeProvider, explorer, chainProblem }) {
  document.title = `${invoice.title} · ${shopName}`
  $('demo').hidden = !demo
  $('shop').textContent = shopName
  $('title').textContent = `${invoice.title}, ${invoice.price} USDT`
  $('status').textContent = invoice.status === 'open' && chainProblem
    ? 'TRON cannot be read at the moment. If you paid, do not pay again. This page updates by itself.'
    : TEXT[invoice.status]
  $('open').hidden = invoice.status !== 'open'
  $('paid').hidden = invoice.status !== 'paid'
  if (invoice.status === 'open' && drawn !== 'open') {
    $('amount').textContent = invoice.amount
    $('copy-amount').replaceChildren(copyButton(invoice.amount, 'Copy amount'))
    $('address').textContent = payTo.address
    $('copy-address').replaceChildren(copyButton(payTo.address, 'Copy address'))
    showQr($('qr'), payTo.qr, payTo.address)
    $('until').textContent = time(invoice.expiresAt)
    $('demo-pay').hidden = !demo
    $('fee-form').hidden = !feeProvider
  }
  if (fee) $('fee-text').textContent = feeText(fee, feeProvider)
  if (invoice.status === 'paid') {
    $('tx').textContent = invoice.paidTx
    if (explorer) $('tx').href = explorer
  }
  drawn = invoice.status
}

async function refresh() {
  let wait = 5000
  try {
    draw(await api(`/api/pay/${encodeURIComponent(id)}`))
    if (drawn !== 'open') return
  } catch (error) {
    $('status').textContent = error.status === 404 ? error.message : 'No connection to the shop. If you paid, do not pay again. Trying again.'
    if (error.status === 404) {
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

$('fee-form').onsubmit = async (event) => {
  event.preventDefault()
  $('fee-error').textContent = ''
  $('fee-link').replaceChildren()
  try {
    const { link } = await api(`/api/pay/${encodeURIComponent(id)}/fee-link?from=${encodeURIComponent($('from').value.trim())}`)
    $('fee-link').append(
      el('a', { href: link, target: '_blank', rel: 'noopener', textContent: 'Open the energy order' }),
      ' First buy the energy, wait until it has arrived, then send the USDT within 50 minutes.',
    )
  } catch (error) {
    $('fee-error').textContent = error.message
  }
}

refresh()
