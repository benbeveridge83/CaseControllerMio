import test from 'node:test'
import assert from 'node:assert/strict'
import { createSangomaCdrClient, groupSangomaLegs } from '../lib/recordings/sangomaCdr.js'

const tokenUrl = 'https://pbx.example.test/admin/api/api/token'
const graphqlUrl = 'https://pbx.example.test/admin/api/api/gql'
const client = options => createSangomaCdrClient({ tokenUrl, graphqlUrl, clientId: 'fixture-id', clientSecret: 'fixture-secret', ...options })
const range = { startDate: '2026-12-01', endDate: '2026-12-02' }
const res = (data, status = 200) => new Response(JSON.stringify(data), {status})
const page = (cdrs, totalCount) => res({data:{fetchAllCdrs:{cdrs,totalCount,status:true}}})
const leg = (uniqueid, sequence = 1) => ({uniqueid,sequence,linkedid:uniqueid})
const token = () => res({access_token:'fixture-token',token_type:'Bearer',expires_in:3600})

test('OAuth scope, same origin, pagination, no redirects, token reused', async () => {
  let tokens=0, offsets=[]
  const c = client({pageSize: 1, fetchImpl: async (url, options) => {
    assert.equal(options.redirect,'error')
    if (url === tokenUrl) {
      tokens++
      assert.equal(options.body.get('grant_type'),'client_credentials')
      assert.equal(options.body.get('scope'),'gql:cdr:read')
      return token()
    }
    assert.equal(url, graphqlUrl)
    assert.equal(options.headers.Authorization,'Bearer fixture-token')
    const body=JSON.parse(options.body); offsets.push(body.variables.after)
    assert.match(body.query,/fetchAllCdrs/)
    return page([leg('leg-'+body.variables.after)], 2)
  }})
  assert.equal((await c.fetchCdrs(range)).length,2)
  assert.equal(tokens,1); assert.deepEqual(offsets,[0,1])
})
test('refuses invalid endpoints and cross-origin credential transmission', () => {
  assert.throws(()=>client({tokenUrl:'http://pbx.example.test/admin/api/api/token'}), /HTTPS/)
  assert.throws(()=>client({graphqlUrl:'https://other.example.test/admin/api/api/gql'}), /configuration/)
})
test('auth retry only once, no credential or raw server response in errors', async () => {
  let auth=0, calls=0
  const c=client({fetchImpl:async url => url===tokenUrl ? (auth++,token()) : (calls++,res({error:'fixture-secret'},401))})
  await assert.rejects(c.fetchCdrs(range),e=>e.code==='SANGOMA_AUTH' && !e.message.includes('fixture-secret'))
  assert.equal(auth,2); assert.equal(calls,2)
})
test('duplicates and incomplete paging never return partial data', async () => {
  const repeated=client({pageSize:1,fetchImpl:async url=>url===tokenUrl?token():page([leg('same')],2)})
  await assert.rejects(repeated.fetchCdrs(range),{code:'SANGOMA_PAGING'})
  const truncated=client({maxPages:1,pageSize:1,fetchImpl:async url=>url===tokenUrl?token():page([leg('one')],2)})
  await assert.rejects(truncated.fetchCdrs(range),{code:'SANGOMA_PAGING'})
})
test('invalid date ranges and GraphQL errors are rejected',async()=>{
  const c=client({fetchImpl:async url=>url===tokenUrl?token():res({errors:[{message:'private raw CDR'}]})})
  await assert.rejects(c.fetchCdrs({startDate:'2026-02-30',endDate:'2026-03-01'}),{code:'SANGOMA_RANGE'})
  await assert.rejects(c.fetchCdrs(range),e=>e.code==='SANGOMA_SCHEMA'&&!e.message.includes('raw CDR'))
})

// Deliberately fictional numbers and extensions; configure actual values only
// on the authorized server, never in the public repository.
const config = {sharedDid:'5125550100',ringGroups:{601:'family_law',602:'personal_injury'},mailboxes:{201:'family_law',202:'personal_injury'},excludedNumbers:['5125550102'],outboundExtensions:{300:'family_law',301:'personal_injury'}}
const inbound = (id,src='5125550101')=>({linkedid:id,src,did:'5125550100',dcontext:'from-pstn',dst:'s',disposition:'ANSWERED'})
const ring = (id,dst,disposition='ANSWERED')=>({linkedid:id,dcontext:'ext-group',dst:String(dst),disposition})
test('shared DID grouped by route evidence, not forwarding or caller number',()=>{
  const result=groupSangomaLegs([
    inbound('a'),ring('a',601),inbound('b'),ring('b',602),
    {linkedid:'b',src:'5125550100',dst:'5125550102',disposition:'ANSWERED',recordingfile:'sensitive-filename.wav'},
  ],config)
  assert.equal(result[0].department,'family_law')
  assert.equal(result[1].department,'personal_injury')
  assert.equal(result[1].callerNumber,'5125550101')
  assert.equal(result[1].recordingExists,true)
  assert.equal(result[1].ivrSelection,null)
  assert.equal(result[1].outcome,'unverified')
  assert.ok(!JSON.stringify(result).includes('sensitive-filename'))
})
test('external answered leg plus missed group and voicemail is not human answer',()=>{
  const [r]=groupSangomaLegs([
    inbound('a'),ring('a',602,'NO ANSWER'),
    {linkedid:'a',disposition:'ANSWERED',dst:'5125550102'},
    {linkedid:'a',lastapp:'VoiceMail',dst:'vmu202',disposition:'ANSWERED'}
  ],config)
  assert.equal(r.department,'personal_injury'); assert.equal(r.missed,true)
  assert.equal(r.outcome,'voicemail_reached')
})
test('unknown, conflicting, shared DID alone, external number alone fail closed',()=>{
  const rows=groupSangomaLegs([
    inbound('a'),{linkedid:'a',dst:'5125550102'},
    inbound('b'),ring('b',601),ring('b',602),
    inbound('c'),ring('c',601),{linkedid:'c',lastapp:'VoiceMail',dst:'vmu202'},
    {linkedid:'d',dcontext:'from-internal',dst:'5125550102',src:'untrusted'},
  ],config)
  assert.ok(rows.every(r=>r.department===null))
})
test('outbound requires mapped real extension, unknown routes stay unclassified',()=>{
  const [a,b]=groupSangomaLegs([
    {linkedid:'a',dcontext:'from-internal',src:'301',dst:'5125550101'},
    {linkedid:'b',dcontext:'from-internal',src:'999',dst:'5125550101'},
  ],config)
  assert.equal(a.department,'personal_injury'); assert.equal(a.direction,'outbound')
  assert.equal(b.department,null);assert.equal(b.direction,'unknown')
})
test('caller IDs conflicting or self number are not used for matter matching',()=>{
  const [a,b]=groupSangomaLegs([
    inbound('a','5125550101'),inbound('a','5125550103'),ring('a',602),
    inbound('b','5125550100'),ring('b',602)
  ],config)
  assert.equal(a.callerNumber,null);assert.equal(b.callerNumber,null)
  assert.throws(()=>groupSangomaLegs([{uniqueid:'a'}],config),{code:'SANGOMA_SCHEMA'})
})
