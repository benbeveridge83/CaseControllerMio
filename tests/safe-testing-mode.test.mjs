import test from 'node:test'
import assert from 'node:assert/strict'
import { isSafeTestingMode, safeTestingReason } from '../lib/paralegal/safeTestingMode.js'

const TESTING_URL = 'https://gcsqcaxmcayhbtacdnmz.supabase.co'
const OTHER_URL = 'https://vnnkxqpyndidnjbrbywz.supabase.co'

test('safe testing mode is forced by the explicit flag', () => {
  assert.equal(isSafeTestingMode({ PARALEGAL_SAFE_TESTING_MODE: 'true', SUPABASE_URL: OTHER_URL }), true)
  assert.equal(isSafeTestingMode({ PARALEGAL_SAFE_TESTING_MODE: 'false', SUPABASE_URL: TESTING_URL }), false)
})

test('safe testing mode defaults on for the isolated testing branch', () => {
  assert.equal(isSafeTestingMode({ SUPABASE_URL: TESTING_URL }), true)
  assert.equal(safeTestingReason({ SUPABASE_URL: TESTING_URL }), 'testing-branch')
})

test('safe testing mode defaults off for non-testing hosts and empty env', () => {
  assert.equal(isSafeTestingMode({ SUPABASE_URL: OTHER_URL }), false)
  assert.equal(isSafeTestingMode({}), false)
  assert.equal(safeTestingReason({}), 'off')
})
