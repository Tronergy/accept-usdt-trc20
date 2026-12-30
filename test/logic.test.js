import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isTronAddress, toArgument } from '../src/address.js'
import { readConfig } from '../src/config.js'
import { formatUsdt, parseUsdt } from '../src/money.js'
import { parsePayoutList } from '../src/payouts.js'

const A = 'TBkeDcexBphUUSU6y4DnZsY4MpdeKJnTJN'
const B = 'THEoo4gXfWMjuNyn8w8TMV1JvviFQxg45N'

test('amounts are exact and never pass through a float', () => {
  assert.equal(parseUsdt('0.000001'), 1n)
  assert.equal(parseUsdt('999999999999.999999'), 999_999_999_999_999_999n)
  assert.equal(formatUsdt(25_011_000n), '25.011')
  assert.equal(formatUsdt(25_000_000n), '25.00')
  for (let units = 0n; units < 3_000_000n; units += 7_919n) assert.equal(parseUsdt(formatUsdt(units)), units)
  for (const wrong of ['', '-1', '1,5', '1.0000001', '1e3', ' ', 'NaN', '.5', '0x10', null]) assert.throws(() => parseUsdt(wrong), TypeError)
})

test('an address with one wrong letter is refused', () => {
  assert.ok(isTronAddress(A))
  assert.equal(isTronAddress(A.replace('J', 'K')), false)
  assert.equal(isTronAddress('0x0000000000000000000000000000000000000000'), false)
  assert.equal(isTronAddress(undefined), false)
  assert.match(toArgument(A), /^0{24}[0-9a-f]{40}$/)
})

test('a payout list reports every mistake with its line', () => {
  const good = parsePayoutList(`name,address,amount\nAnna, ${A}, 120.50\n\nBen\t${B}\t3`, { ownAddress: null })
  assert.deepEqual(good.errors, [])
  assert.deepEqual(good.rows.map((row) => [row.line, row.name, row.units]), [[2, 'Anna', 120_500_000n], [4, 'Ben', 3_000_000n]])

  const bad = parsePayoutList([`Anna, ${A}, 1`, `Anna again, ${A}, 1.00`, `Ben, ${B}, 120,50`, `Eve, ${B.slice(0, -1)}x, 1`, `Me, ${B}, 1`, `Zero, ${A}, 0`].join('\n'), { ownAddress: B })
  assert.deepEqual(bad.errors.map((error) => error.line), [2, 3, 4, 5, 6])
  assert.equal(parsePayoutList('  \n', { ownAddress: null }).errors.length, 1)
})

test('settings: demo without an address, and no start with a wrong one', () => {
  const demo = readConfig({})
  assert.ok(demo.demo)
  assert.equal(isTronAddress(demo.receiveAddress), false)
  assert.equal(demo.feeProvider, 'none')
  assert.equal(readConfig({ RECEIVE_ADDRESS: A }).feeProvider, 'tronergy')
  assert.equal(readConfig({ RECEIVE_ADDRESS: A, TRON_NETWORK: 'nile' }).feeProvider, 'none')
  for (const env of [{ RECEIVE_ADDRESS: `${A}x` }, { TRON_NETWORK: 'shasta' }, { ADMIN_PASSWORD: 'short' }, { FEE_PROVIDER: 'other' }]) assert.throws(() => readConfig(env))
})
