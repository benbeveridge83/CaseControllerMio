import test from 'node:test'
import assert from 'node:assert/strict'
import { assertAllowedUrl } from '../lib/court/sandboxDriver.js'

test('assertAllowedUrl permits https within the allowlist', () => {
  assert.doesNotThrow(() => assertAllowedUrl('https://example.com/case', ['example.com']))
  assert.doesNotThrow(() => assertAllowedUrl('https://sub.example.com/x', ['example.com']))
})

test('assertAllowedUrl blocks private networks, metadata, internal hosts, and disallowed domains', () => {
  assert.throws(() => assertAllowedUrl('http://10.0.0.1'), /private|blocked/i)
  assert.throws(() => assertAllowedUrl('http://169.254.169.254/latest/meta-data'), /metadata/)
  assert.throws(() => assertAllowedUrl('http://192.168.1.10'), /private/i)
  assert.throws(() => assertAllowedUrl('https://evil.internal'), /internal/i)
  assert.throws(() => assertAllowedUrl('https://notallowed.com', ['example.com']), /not in the allowed list/)
  assert.throws(() => assertAllowedUrl('ftp://example.com'), /http/)
})

test('assertAllowedUrl blocks non-http protocols', () => {
  assert.throws(() => assertAllowedUrl('file:///etc/passwd'), /http/)
  assert.throws(() => assertAllowedUrl('data:text/html,hi'), /http/)
})
