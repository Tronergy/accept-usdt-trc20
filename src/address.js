import bs58check from 'bs58check'

export function isTronAddress(text) {
  if (typeof text !== 'string' || !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(text)) return false
  try {
    const bytes = bs58check.decode(text)
    return bytes.length === 21 && bytes[0] === 0x41
  } catch {
    return false
  }
}

/** The address as a 32-byte contract argument, in hex. */
export function toArgument(address) {
  return Buffer.from(bs58check.decode(address)).subarray(1).toString('hex').padStart(64, '0')
}
