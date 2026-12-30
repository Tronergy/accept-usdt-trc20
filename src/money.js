// USDT has 6 decimals. All money in this app is a BigInt number of millionths, never a float.

export function parseUsdt(text, maxDecimals = 6) {
  const match = /^(\d{1,12})(?:\.(\d+))?$/.exec(String(text ?? '').trim())
  if (!match) throw new TypeError(`"${text}" is not an amount. Write it like 25 or 25.50, with a dot and no spaces.`)
  const decimals = match[2] ?? ''
  if (decimals.length > maxDecimals) throw new TypeError(`"${text}" has more than ${maxDecimals} decimals.`)
  return BigInt(match[1]) * 1_000_000n + BigInt(decimals.padEnd(6, '0'))
}

export function formatUsdt(units) {
  const value = BigInt(units)
  const decimals = (value % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '').padEnd(2, '0')
  return `${value / 1_000_000n}.${decimals}`
}
