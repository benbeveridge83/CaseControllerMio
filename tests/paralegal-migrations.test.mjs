import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const court = readFileSync(new URL('../supabase/migrations/20261205110000_court_records_v1.sql', import.meta.url), 'utf8')
const monitoring = readFileSync(new URL('../supabase/migrations/20261205120000_court_monitoring_v1.sql', import.meta.url), 'utf8')
const actions = readFileSync(new URL('../supabase/migrations/20261205100000_paralegal_actions_v1.sql', import.meta.url), 'utf8')
const verify = readFileSync(new URL('../supabase/migrations/verify_paralegal_court_rls.sql', import.meta.url), 'utf8')

test('portal registry SELECT is restricted to authenticated', () => {
  assert.match(court, /for select to authenticated using \(true\)/)
  assert.doesNotMatch(court, /for select using \(true\)/)
})

test('credentials are isolated to the service role (no public/anon/authenticated)', () => {
  assert.match(court, /revoke all on public\.mio_court_portal_credentials from public, anon, authenticated;/)
  assert.match(court, /grant all on public\.mio_court_portal_credentials to service_role;/)
})

test('short-name county rows are normalized to canonical names before seeding', () => {
  assert.match(court, /set county = 'Brazoria County'.*where county = 'Brazoria'/s)
  assert.match(court, /set county = 'Harris County'.*where county = 'Harris'/s)
  assert.match(court, /set county = 'Galveston County'.*where county = 'Galveston'/s)
})

test('monitoring access is owner-scoped across all four verbs', () => {
  assert.match(monitoring, /for select using \(auth\.uid\(\) = user_id\)/)
  assert.match(monitoring, /for insert with check \(auth\.uid\(\) = user_id\)/)
  assert.match(monitoring, /for update using \(auth\.uid\(\) = user_id\)/)
  assert.match(monitoring, /for delete using \(auth\.uid\(\) = user_id\)/)
})

test('explicit grants revoke PUBLIC and anon/authenticated on each table', () => {
  for (const table of ['mio_court_portals', 'mio_court_portal_credentials', 'mio_court_retrievals']) {
    assert.match(court, new RegExp(`revoke all on public\\.${table} from public, anon, authenticated;`), table)
  }
  assert.match(monitoring, /revoke all on public\.mio_court_monitoring from public, anon, authenticated;/)
  assert.match(actions, /revoke all on public\.mio_paralegal_actions from public, anon, authenticated;/)
})

test('verification script checks PUBLIC via table_privileges, not has_table_privilege(\'public\')', () => {
  assert.match(verify, /grantee = 'PUBLIC'/)
  assert.doesNotMatch(verify, /has_table_privilege\('public'/)
})

test('verification script inspects both USING and WITH CHECK expressions', () => {
  assert.match(verify, /qual::text/)
  assert.match(verify, /with_check::text/)
})

test('all migrations are idempotent (drop policy if exists / create if not exists)', () => {
  assert.match(court, /drop policy if exists/)
  assert.match(court, /create table if not exists/)
  assert.match(monitoring, /drop policy if exists/)
  assert.match(actions, /drop policy if exists/)
})
