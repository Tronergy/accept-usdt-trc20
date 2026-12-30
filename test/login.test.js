import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openDesk } from './desk.js'

test('many wrong passwords at the same moment are stopped after ten', async () => {
  const { call } = await openDesk()
  const answers = await Promise.all(Array.from({ length: 200 }, (_, index) => call('/api/admin/login', { password: `guess number ${index}` })))
  assert.equal(answers.filter((answer) => answer.status === 401).length, 10)
})

test('right passwords do not use up the attempts', async () => {
  const { call } = await openDesk()
  for (let index = 0; index < 15; index++) assert.equal((await call('/api/admin/login', { password: 'correct horse battery' })).status, 200)
})
