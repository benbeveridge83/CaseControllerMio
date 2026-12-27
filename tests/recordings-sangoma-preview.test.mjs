import test from 'node:test'
import assert from 'node:assert/strict'
import { sangomaPreviewStatus, readSangomaPreview } from '../lib/recordings/sangomaPreview.js'
const env={VERCEL_ENV:'preview',RECORDINGS_PRODUCTION_SUPABASE_URL:'https://zyxwvutsrqponmlkjihg.supabase.co',RECORDINGS_STAGING_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',VITE_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',SANGOMA_PREVIEW_ENABLED:'1',SANGOMA_TOKEN_URL:'https://pbx.example.test/admin/api/api/token',SANGOMA_GRAPHQL_URL:'https://pbx.example.test/admin/api/api/gql',SANGOMA_CLIENT_ID:'test',SANGOMA_CLIENT_SECRET:'secret',SANGOMA_ROUTE_CONFIG:JSON.stringify({sharedDid:'5125550100',ringGroups:{601:'family_law',602:'personal_injury'},mailboxes:{202:'personal_injury'}})}
const date='2026-12-01'
const row=(sequence,fields)=>({uniqueid:'secret-call-id',linkedid:'secret-call-id',sequence,calldate:date+' 11:00:00',...fields})
test('preview only, configured only, no secret in status',async()=>{
  assert.equal(sangomaPreviewStatus(env).callLogs,'ready_to_test')
  assert.equal(sangomaPreviewStatus({...env,VERCEL_ENV:'production'}).enabled,false)
  assert.equal(sangomaPreviewStatus({...env,SANGOMA_CLIENT_SECRET:''}).configured,false)
  assert.ok(!JSON.stringify(sangomaPreviewStatus(env)).includes('secret'))
  await assert.rejects(readSangomaPreview({scope:['*'],date,env:{...env,VERCEL_ENV:'production'}}),{code:'SANGOMA_DISABLED'})
})
test('denied or department-only user cannot make provider request',async()=>{
  for (const scope of [[],['personal_injury'],['family_law','personal_injury']]) {
    await assert.rejects(readSangomaPreview({scope,date,env,fetchImpl:()=>assert.fail('network call')}),{statusCode:403})
  }
})
test('invalid date stops network request',async()=>{
  await assert.rejects(readSangomaPreview({scope:['*'],date:'2026-02-30',env,fetchImpl:()=>assert.fail('network call')}),{statusCode:400})
})
test('aggregate-only diagnostic deduplicates legs, excludes other dates, distinguishes voicemail and recording evidence',async()=>{
  const rows=[row(1,{did:'5125550100',dcontext:'from-pstn',src:'5125550101'}),row(2,{dcontext:'ext-group',dst:'602',disposition:'NO ANSWER'}),row(3,{lastapp:'VoiceMail',dst:'vmu202',recordingfile:'private.wav'}),{...row(4,{}),linkedid:'other',uniqueid:'other',calldate:'2026-12-02 01:00:00'}]
  const result=await readSangomaPreview({scope:['*'],date,env,fetchImpl:async(url)=>new Response(JSON.stringify(url===env.SANGOMA_TOKEN_URL?{access_token:'test',expires_in:3600}:{data:{fetchAllCdrs:{status:true,totalCount:rows.length,cdrs:rows}}}))})
  assert.equal(result.calls,1)
  assert.deepEqual(result.stats,{family_law:0,personal_injury:1,unclassified:0,voicemailReached:1,noAnswer:0,recordingReferenced:1})
  assert.doesNotMatch(JSON.stringify(result),/5125550101|private.wav|secret-call-id/)
})
