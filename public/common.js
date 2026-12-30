export const $ = (id) => document.getElementById(id)

/** Makes an element. Text always goes in as text, so names and titles from people cannot become HTML. */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children.filter((child) => child !== null && child !== undefined))
  return node
}

export async function api(path, body) {
  const response = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const answer = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(answer.error ?? 'The server did not answer. Try again.'), { status: response.status, errors: answer.errors })
  return answer
}

/** The QR code is an SVG that our own server made from a checked address. */
export function showQr(image, svg, address) {
  image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`
  image.alt = `QR code of the address ${address}`
}

export function showAmount(target, amount) {
  target.textContent = amount
  target.classList.toggle('long-amount', amount.length >= 14)
}

export function copyButton(text, label, caption = 'Copy') {
  const button = el('button', { type: 'button', textContent: caption, ariaLabel: label, ariaLive: 'polite' })
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text)
      button.textContent = 'Copied'
    } catch {
      button.textContent = 'Select the text and copy it'
    }
    button.ariaLabel = button.textContent
    setTimeout(() => {
      button.textContent = caption
      button.ariaLabel = label
    }, 2000)
  }
  return button
}

const localTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
export const time = (ms) => localTime.format(ms)

/** The cost for the person who sends, in plain words. Parts that could not be read are left out. */
export function feeText(fee, providerName) {
  if (!fee?.burnTrx) return 'The network fee could not be read now. Your wallet shows it before you confirm.'
  const burn = `Without energy, this transfer burns ${fee.burnTrx} TRX from the sending wallet.`
  return fee.rent ? `${burn} Renting the energy from ${providerName} first costs ${fee.rent.trx} TRX now.` : burn
}
