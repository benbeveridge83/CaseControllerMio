import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { assertMatterAccess } from '../lib/paralegal/matterAccess.js'

const authz = readFileSync(new URL('../supabase/migrations/20261205130000_paralegal_authz_v1.sql', import.meta.url), 'utf8')

test('is_firm_staff gates on the firm domain via a security-definer function', () => {
  assert.match(authz, /create or replace function public\.is_firm_staff\(\)/)
  assert.match(authz, /security definer/)
  assert.match(authz, /lower\(email\) like '%@beveridgelawfirm\.com'/)
})

test('authz migration staff-gates reads and makes monitoring service-role only', () => {
  assert.match(authz, /using \(public\.is_firm_staff\(\)\)/)
  assert.match(authz, /auth\.uid\(\) = user_id and public\.is_firm_staff\(\)/)
  assert.match(authz, /drop policy if exists "mio_court_monitoring_insert_own"/)
  assert.match(authz, /revoke all on public\.mio_court_monitoring from public, anon, authenticated;/)
  assert.match(authz, /grant all on public\.mio_court_monitoring to service_role;/)
})

test('assertMatterAccess authorizes firm staff for an existing matter', async () => {
  const firm = { email: 'ben@beveridgelawfirm.com' }
  assert.equal(await assertMatterAccess({}, '', firm), true)
  const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'x' }, error: null }) }) }) }) }
  assert.equal(await assertMatterAccess(db, '11111111-2222-4333-8444-555555555555', firm), true)
})

test('assertMatterAccess denies non-firm-staff regardless of matter existence', async () => {
  const outsider = { email: 'client@example.com' }
  const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'x' }, error: null }) }) }) }) }
  await assert.rejects(assertMatterAccess(db, '11111111-2222-4333-8444-555555555555', outsider), { code: 'MATTER_ACCESS_DENIED' })
  await assert.rejects(assertMatterAccess({}, '', outsider), { code: 'MATTER_ACCESS_DENIED' })
  await assert.rejects(assertMatterAccess(db, '11111111-2222-4333-8444-555555555555', undefined), { code: 'MATTER_ACCESS_DENIED' })
})

test('assertMatterAccess rejects invalid and missing matter ids for firm staff', async () => {
  const firm = { email: 'ben@beveridgelawfirm.com' }
  await assert.rejects(assertMatterAccess({}, 'not-a-uuid', firm), /not valid/)
  const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }
  await assert.rejects(assertMatterAccess(db, '11111111-2222-4333-8444-555555555555', firm), /does not exist/)
})
