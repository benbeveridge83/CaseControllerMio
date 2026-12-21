import test from 'node:test'
import assert from 'node:assert/strict'
import { sealContinuation, unsealContinuation, continuationSecret } from '../lib/paralegal/continuation.js'

test('continuation seals and unseals state for the same user', () => {
  const env = { AI_GATEWAY_API_KEY: 'secret-key' }
  const state = { messages: [{ role: 'user', content: 'hi' }], executed: ['a'], totalInput: 5, totalOutput: 2, requestCount: 1, steps: [] }
  const token = sealContinuation({ assignmentId: 'asg-1', state }, { userId: 'user-1', env })
  assert.ok(typeof token === 'string' && token.includes('.'))

  const result = unsealContinuation(token, { userId: 'user-1', env })
  assert.equal(result.assignmentId, 'asg-1')
  assert.deepEqual(result.state, state)
})

test('continuation rejects a token from a different user', () => {
  const env = { AI_GATEWAY_API_KEY: 'secret-key' }
  const token = sealContinuation({ assignmentId: 'asg-1', state: { messages: [] } }, { userId: 'user-1', env })
  assert.throws(() => unsealContinuation(token, { userId: 'user-2', env }), /does not belong/)
})

test('continuation rejects a tampered token', () => {
  const env = { AI_GATEWAY_API_KEY: 'secret-key' }
  const token = sealContinuation({ assignmentId: 'asg-1', state: { messages: [] } }, { userId: 'user-1', env })
  const [body, sig] = token.split('.')
  const tampered = Buffer.from(body, 'base64url').toString('utf8').replace('asg-1', 'asg-2')
  const badToken = `${Buffer.from(tampered, 'utf8').toString('base64url')}.${sig}`
  assert.throws(() => unsealContinuation(badToken, { userId: 'user-1', env }), /signature is invalid/)
})

test('continuation rejects an expired token', async () => {
  const env = { AI_GATEWAY_API_KEY: 'secret-key' }
  const token = sealContinuation({ assignmentId: 'asg-1', state: { messages: [] } }, { userId: 'user-1', env })
  // Patch the expiry by re-signing a payload with an exp in the past.
  const [body] = token.split('.')
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  payload.exp = Date.now() - 1000
  const crypto = await import('node:crypto')
  const newBody = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const newSig = crypto.createHmac('sha256', 'secret-key').update(newBody).digest('base64url')
  assert.throws(() => unsealContinuation(`${newBody}.${newSig}`, { userId: 'user-1', env }), /expired/)
})

test('continuation requires a server secret', () => {
  assert.equal(continuationSecret({}), '')
  assert.throws(() => sealContinuation({ assignmentId: 'x', state: {} }, { userId: 'u', env: {} }), /server secret/)
})
