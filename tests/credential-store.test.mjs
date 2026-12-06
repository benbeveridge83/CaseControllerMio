import test from 'node:test'
import assert from 'node:assert/strict'
import { createCourtCredentialStore, courtCredentialKeyConfigured, encryptCredential, decryptCredential } from '../lib/court/credentialStore.js'

test('courtCredentialKeyConfigured reports presence without exposing the value', () => {
  assert.equal(courtCredentialKeyConfigured({ COURT_CREDENTIAL_ENCRYPTION_KEY: 'supersecret' }), true)
  assert.equal(courtCredentialKeyConfigured({ COURT_CREDENTIAL_ENCRYPTION_KEY: '' }), false)
  assert.equal(courtCredentialKeyConfigured({}), false)
})

test('credential store no longer falls back to the service-role key', () => {
  assert.throws(
    () => createCourtCredentialStore({ url: 'https://x.supabase.co', serviceKey: 'service-role-key', env: {} }),
    /COURT_CREDENTIAL_ENCRYPTION_KEY is required/
  )
})

test('encrypt/decrypt round-trips and never stores the plaintext', () => {
  const ciphertext = encryptCredential('enc-key', JSON.stringify({ user: 'ben', pass: 'hunter2' }))
  assert.equal(decryptCredential('enc-key', ciphertext), '{"user":"ben","pass":"hunter2"}')
  assert.ok(!ciphertext.includes('hunter2'))
  assert.throws(() => decryptCredential('wrong-key', ciphertext))
})
