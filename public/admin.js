import { $, api, copyButton, el, feeText, showQr, time } from './common.js'

const INVOICE = { open: 'Waiting', paid: 'Paid', expired: 'Ended, not paid' }
const PAYOUT = { to_pay: 'To pay', checking: 'Sent, looking for it on TRON', paid: 'Paid', cancelled: 'Cancelled' }
let current = null
let timer = null

const button = (text, action) => {
  const node = el('button', { type: 'button', textContent: text })
  node.onclick = async () => {
    node.disabled = true
    $('message').textContent = ''
    try {
      await action(node)
      await load()
    } catch (error) {
      $('message').textContent = error.message
    }
    node.disabled = false
  }
  return node
}
const cells = (...items) => el('tr', {}, ...items.map((item) => el('td', {}, ...[item].flat())))
const txLink = (tx) => (current.explorer ? el('a', { href: current.explorer + tx, target: '_blank', rel: 'noreferrer', textContent: 'Transaction' }) : '')

function draw(data) {
  current = data
  $('name').textContent = data.shopName
  $('notices').replaceChildren(...[
    data.demo && 'Demo: no real money. Set RECEIVE_ADDRESS to your own TRON address and restart to accept USDT.',
    data.network === 'nile' && 'Nile test network: this USDT has no value.',
    data.temporaryPassword && 'Set ADMIN_PASSWORD. Now the password changes at each start.',
    !data.demo && data.localDatabase && 'The data is in a folder of this app. Set DATABASE_URL if your host deletes files on each deploy.',
    data.chainProblem && `TRON cannot be read at the moment: ${data.chainProblem}. Nothing is lost, it tries again.`,
  ].filter(Boolean).map((text) => el('li', { textContent: text })))

  $('no-invoices').hidden = data.invoices.length > 0
  $('invoices').hidden = data.invoices.length === 0
  $('invoices').tBodies[0].replaceChildren(...data.invoices.map((invoice) => cells(
    invoice.title,
    `${invoice.amount} USDT`,
    INVOICE[invoice.status] + (invoice.late ? ', after the end' : ''),
    invoice.status === 'open'
      ? [el('a', { href: `/pay/${invoice.id}`, target: '_blank', textContent: 'Open' }), ' ', copyButton(`${location.origin}/pay/${invoice.id}`, 'Copy link')]
      : invoice.paidTx ? txLink(invoice.paidTx) : '',
  )))

  const waiting = data.invoices.filter((invoice) => invoice.status !== 'paid')
  $('unmatched-box').hidden = data.unmatched.length === 0
  // Do not redraw while the person chooses an invoice in this list.
  if (!$('unmatched').contains(document.activeElement)) {
    $('unmatched').replaceChildren(...data.unmatched.map((money) => {
      const choice = el('select', { ariaLabel: 'Invoice' }, el('option', { value: '', textContent: 'Choose an invoice' }),
        ...waiting.map((invoice) => el('option', { value: invoice.id, textContent: `${invoice.title}, ${invoice.amount} USDT` })))
      return cells(`${money.amount} USDT`, money.from, time(money.at), [
        choice,
        button('It pays this invoice', async () => {
          if (!choice.value) throw new Error('Choose an invoice first.')
          await api('/api/admin/unmatched/assign', { txid: money.txid, invoiceId: choice.value })
        }),
        button('Not for an invoice', () => api('/api/admin/unmatched/close', { txid: money.txid })),
        txLink(money.txid),
      ])
    }))
  }

  $('no-payouts').hidden = data.payouts.length > 0
  $('payouts').hidden = data.payouts.length === 0
  $('payouts').tBodies[0].replaceChildren(...data.payouts.map((payout) => cells(
    payout.name, payout.address, `${payout.amount} USDT`, PAYOUT[payout.status],
    payout.status === 'to_pay' ? [button('Pay', () => openPayment(payout.id)), button('Cancel', () => api(`/api/admin/payouts/${payout.id}/cancel`, {}))]
      : payout.status === 'checking' ? button('I did not send it', async () => {
        if (confirm('Look in your wallet first. Is there really no transfer to this address? If there is one, a second payment is lost.')) await api(`/api/admin/payouts/${payout.id}/not-sent`, {})
      })
        : payout.paidTx ? txLink(payout.paidTx) : '',
  )))
}

async function openPayment(id) {
  const { payout, from, qr, fee, feeProvider, feeLink } = await api(`/api/admin/payouts/${id}`)
  if (payout.status !== 'to_pay') return
  $('pay-title').textContent = `Pay ${payout.name}`
  $('pay-from').textContent = from
  $('pay-amount').textContent = payout.amount
  $('pay-copy-amount').replaceChildren(copyButton(payout.amount, 'Copy amount'))
  $('pay-address').textContent = payout.address
  $('pay-copy-address').replaceChildren(copyButton(payout.address, 'Copy address'))
  showQr($('pay-qr'), qr, payout.address)
  $('pay-fee').textContent = feeText(fee, feeProvider)
  $('pay-link').replaceChildren(...(feeLink ? [el('a', { href: feeLink, target: '_blank', rel: 'noopener', textContent: 'Rent energy for this payment' }), ' Wait until the energy has arrived, then send the USDT within 50 minutes.'] : []))
  $('pay-sent').onclick = () => finish(`/api/admin/payouts/${id}/sent`)
  $('pay-demo').hidden = !current.demo
  $('pay-demo').onclick = () => finish(`/api/admin/demo/payouts/${id}`)
  $('pay').showModal()
}

async function finish(path) {
  try {
    await api(path, {})
    $('pay').close()
    await load()
  } catch (error) {
    $('pay-fee').textContent = error.message
  }
}

async function load() {
  clearTimeout(timer)
  try {
    draw(await api('/api/admin/overview'))
    $('login').hidden = true
    $('desk').hidden = false
  } catch (error) {
    if (error.status === 401) {
      $('desk').hidden = true
      $('login').hidden = false
      return
    }
    $('message').textContent = error.message
  }
  timer = setTimeout(load, 10_000)
}

$('login').onsubmit = async (event) => {
  event.preventDefault()
  $('login-error').textContent = ''
  try {
    await api('/api/admin/login', { password: $('password').value })
    $('password').value = ''
    await load()
  } catch (error) {
    $('login-error').textContent = error.message
  }
}
$('new-invoice').onsubmit = async (event) => {
  event.preventDefault()
  $('message').textContent = ''
  try {
    await api('/api/admin/invoices', { title: $('invoice-title').value, amount: $('invoice-amount').value.trim(), hours: Number($('invoice-hours').value) })
    $('new-invoice').reset()
    await load()
  } catch (error) {
    $('message').textContent = error.message
  }
}
$('new-payouts').onsubmit = async (event) => {
  event.preventDefault()
  $('payout-errors').replaceChildren()
  try {
    await api('/api/admin/payouts', { list: $('payout-list').value })
    $('new-payouts').reset()
    await load()
  } catch (error) {
    const items = error.errors?.map((item) => `Line ${item.line}: ${item.message}`) ?? [error.message]
    $('payout-errors').replaceChildren(...items.map((text) => el('li', { textContent: text })))
  }
}
$('pay-close').onclick = () => $('pay').close()
$('logout').onclick = async () => {
  await api('/api/admin/logout', {}).catch(() => {})
  await load()
}
load()
