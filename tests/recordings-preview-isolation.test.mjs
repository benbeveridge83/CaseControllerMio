import test from 'node:test'
import assert from 'node:assert/strict'
import {isIsolatedRecordingsPreview,assertRecordingsPreviewIsolation} from '../lib/recordings/previewIsolation.js'
const stage='https://abcdefghijklmnopqrst.supabase.co'
const base={VERCEL_ENV:'preview',RECORDINGS_PRODUCTION_SUPABASE_URL:'https://zyxwvutsrqponmlkjihg.supabase.co',RECORDINGS_STAGING_SUPABASE_URL:stage,SUPABASE_URL:stage,VITE_SUPABASE_URL:stage}
test('requires explicit identical isolated server and browser Supabase hosts',()=>{
  assert.equal(isIsolatedRecordingsPreview(base),true)
  for(const env of [{...base,SUPABASE_URL:''},{...base,VITE_SUPABASE_URL:'https://zyxwvutsrqponmlkjihg.supabase.co'},{...base,RECORDINGS_STAGING_SUPABASE_URL:''},{...base,VITE_SUPABASE_URL:stage+'.attacker.test'},{...base,SUPABASE_URL:stage+'/api'}]){
    assert.throws(()=>assertRecordingsPreviewIsolation(env),{code:'RECORDINGS_PREVIEW_ISOLATION'})
  }
})
test('rejects known production and unrelated paralegal branch even if all variables match',()=>{
  for(const host of ['zyxwvutsrqponmlkjihg','gcsqcaxmcayhbtacdnmz']){
    const url='https://'+host+'.supabase.co'
    assert.equal(isIsolatedRecordingsPreview({...base,RECORDINGS_STAGING_SUPABASE_URL:url,SUPABASE_URL:url,VITE_SUPABASE_URL:url}),false)
  }
})
test('does not change production behavior or authorize Sangoma in production',()=>{
  assert.doesNotThrow(()=>assertRecordingsPreviewIsolation({VERCEL_ENV:'production'}))
  assert.equal(isIsolatedRecordingsPreview({...base,VERCEL_ENV:'production'}),false)
})
