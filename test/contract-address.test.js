import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readConfig } from '../src/config.js'
import { parsePayoutList } from '../src/payouts.js'

const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'

test('the address of the USDT contract is refused: money sent there is lost', () => {
  assert.throws(() => readConfig({ RECEIVE_ADDRESS: USDT }), /contract/)
  assert.equal(parsePayoutList(`Anna, ${USDT}, 5`, { ownAddress: null }).errors.length, 1)
})
