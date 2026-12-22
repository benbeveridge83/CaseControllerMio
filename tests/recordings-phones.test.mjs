import test from 'node:test'
import assert from 'node:assert/strict'
import { phoneKey, phoneTail, phonesMatch, comparePhones, redactPhone } from '../lib/recordings/phones.js'

test('phoneKey normalizes formatting and a leading +1 country code', () => {
  assert.equal(phoneKey('+1 (512) 555-0101'), '5125550101')
  assert.equal(phoneKey('15125550101'), '5125550101')
  assert.equal(phoneKey('512-555-0101'), '5125550101')
  assert.equal(phoneKey(''), '')
})

test('phonesMatch treats exact and 10-digit-tail forms as matches', () => {
  assert.equal(phonesMatch('+15125550101', '512-555-0101'), true)
  assert.equal(phonesMatch('+15125550101', '7135550140'), false)
  assert.equal(phonesMatch('', '5125550101'), false)
})

test('comparePhones distinguishes exact from normalized', () => {
  assert.equal(comparePhones('5125550101', '5125550101'), 'exact')
  assert.equal(comparePhones('15125550101', '5125550101'), 'exact') // +1 collapses to the same key
  assert.equal(comparePhones('442012345678', '02012345678'), 'normalized') // same last 10, different full key
  assert.equal(comparePhones('5125550101', '7135550140'), null)
})

test('redactPhone never exposes the full number', () => {
  assert.equal(redactPhone('15125550101'), '(•••) •••-0101')
  assert.equal(redactPhone(''), 'Unknown')
})
