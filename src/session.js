import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

const LIFETIME = 12 * 3_600_000
const digest = (text) => createHash('sha256').update(text).digest()

/** Compares two secrets in the same time for every input. */
export const sameSecret = (left, right) => timingSafeEqual(digest(String(left)), digest(String(right)))

/** A signed end time. A new password ends every old session. */
export function createSessions(password) {
  const key = digest(`session:${password}`)
  const sign = (until) => createHmac('sha256', key).update(String(until)).digest('base64url')
  return {
    issue: () => {
      const until = Date.now() + LIFETIME
      return `${until}.${sign(until)}`
    },
    accepts: (token) => {
      const [until, signature] = String(token ?? '').split('.')
      return Boolean(signature) && Number(until) > Date.now() && sameSecret(signature, sign(until))
    },
    seconds: LIFETIME / 1000,
  }
}
