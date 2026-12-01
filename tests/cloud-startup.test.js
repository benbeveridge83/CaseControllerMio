import test from 'node:test'
import assert from 'node:assert/strict'
import {cloudReadRequest,readMioCloudRows} from '../src/mioCloudRead.js'
import {createMioCloudStore,isAppKey} from '../src/mioCloudStore.js'
import {chunkRows} from './cloud-chunk-fixture.js'

function fixture(initial=[],settings={}) {
  const rows=initial.map(row=>({user_id:'account-a',updated_at:'original',...row}))
  const calls=[],writes=[],disk=new Map()
  const client={from(table){
    const state={table,columns:'*',filters:[],start:0,end:Infinity}
    return {select(columns){state.columns=columns;return this},eq(k,v){state.filters.push(r=>r[k]===v);return this},
      neq(k,v){state.filters.push(r=>r[k]!==v);return this},order(){return this},range(a,b){state.start=a;state.end=b;return this},
      abortSignal(s){state.signal=s;return this},then(resolve,reject){return Promise.resolve().then(()=>{
        calls.push(state)
        if(settings.fail)return {data:null,error:{message:'read denied'},status:settings.fail}
        const data=rows.filter(row=>state.filters.every(f=>f(row))).sort((a,b)=>a.key.localeCompare(b.key)).slice(state.start,state.end+1)
        return {status:200,data:data.map(r=>Object.fromEntries(state.columns.split(',').map(k=>[k,r[k]])))}
      }).then(resolve,reject)}
    }
  },rpc(name,p){
    const fast=name==='mio_cloud_state_read_startup_chunks_v1'
    if(!fast&&name!=='mio_cloud_state_read_chunks_v297'){writes.push(p);return Promise.resolve({error:{message:'Unexpected write'}})}
    const state={rpc:name,...p}
    return {abortSignal(s){state.signal=s;return this},then(resolve,reject){return Promise.resolve().then(async()=>{
      calls.push(state)
      if(settings.fail)return {data:null,error:{message:'read denied'},status:settings.fail}
      if(settings.hook){const result=await settings.hook(state);if(result)return result}
      if(p.p_keys.length>(settings.maxBatch||(fast?32:4)))return {data:null,error:{message:'gateway timeout'},status:504}
      let data=chunkRows(rows,p,fast?524288:262144)
      if(settings.omit)data=data.filter(r=>r.key!==settings.omit)
      if(settings.corrupt)data=settings.corrupt(data)
      return {status:200,data,error:null}
    }).then(resolve,reject)}}
  }}
  const nativeStorage={get length(){return disk.size},key:i=>[...disk.keys()][i],getItem:k=>disk.get(k)??null,setItem:(k,v)=>disk.set(k,v),removeItem:k=>disk.delete(k)}
  const store=createMioCloudStore({client,nativeStorage,delay:60000})
  return {rows,client,calls,writes,disk,settings,store}
}
const row=(key,raw_value)=>({key,raw_value})
const load=(f,options)=>readMioCloudRows(f.client,'account-a',{isAppKey,timeoutMs:3000,retryDelayMs:0,...options})

test('loads 501 keys and a 3.5MB record without any large-record REST request',async()=>{
  const f=fixture([...Array.from({length:501},(_,i)=>row('caseMioFixture'+String(i).padStart(4,'0'),String(i))),
    row('caseMioDraftingTemplates','x'.repeat(3500000)),row('__mio_live_state_snapshot__','obsolete'),row('sb-auth-token','secret')])
  const result=await load(f)
  assert.equal(result.length,502)
  assert.equal(result.find(r=>r.key==='caseMioDraftingTemplates').raw_value,'x'.repeat(3500000))
  assert.ok(f.calls.filter(c=>c.columns).every(c=>c.columns==='key,updated_at'))
  assert.ok(f.calls.filter(c=>c.rpc).every(c=>c.p_keys.length<=4&&c.p_keys.length*c.p_chunk_chars<=262144&&!c.p_keys.includes('__mio_live_state_snapshot__')))
  assert.equal(f.writes.length,0);assert.equal(f.disk.size,0)
})
test('504s are retried as smaller groups without loading partial state',async()=>{
  const f=fixture(Array.from({length:9},(_,i)=>row('caseMioFixture'+i,String(i))),{maxBatch:1})
  assert.equal((await load(f)).length,9)
  assert.ok(f.calls.some(c=>c.p_keys?.length===4));assert.ok(f.calls.some(c=>c.p_keys?.length===1))
})
test('JSON-only legacy rows, Unicode, and empty strings reassemble exactly',async()=>{
  const content=('x\u{1F600}\u00e9').repeat(90000)
  const f=fixture([row('caseMioEmpty',''),{key:'caseMioLegacy',raw_value:null,json_value:{preserve:true}},row('caseMioUnicode',content)])
  await f.store.prepare('account-a')
  assert.equal(f.store.storage.getItem('caseMioEmpty'),'')
  assert.deepEqual(JSON.parse(f.store.storage.getItem('caseMioLegacy')),{preserve:true})
  assert.equal(f.store.storage.getItem('caseMioUnicode'),content)
})
test('missing records keep writes disabled; same-account retry recovers',async()=>{
  const f=fixture([row('caseMioImportant','original'),row('caseMioOther','other')],{omit:'caseMioImportant'})
  await assert.rejects(f.store.prepare('account-a'),/not returned/)
  f.store.activate();assert.equal(f.store.status().phase,'error')
  assert.equal(await f.store.saveNow('caseMioImportant','empty'),false);assert.equal(f.writes.length,0)
  assert.equal(f.store.records().length,0)
  delete f.settings.omit;await f.store.prepare('account-a');f.store.activate()
  assert.equal(f.store.status().phase,'ready');assert.equal(f.store.storage.getItem('caseMioImportant'),'original')
})
test('failed refresh preserves pending edits and previous values',async()=>{
  const f=fixture([row('caseMioImportant','original')]);await f.store.prepare('account-a');f.store.activate()
  f.store.stage('caseMioImportant','unsaved');f.settings.fail=401
  await assert.rejects(f.store.prepare('account-a'))
  assert.equal(f.store.storage.getItem('caseMioImportant'),'unsaved');assert.equal(f.store.status().pending,1)
  assert.equal(f.writes.length,0);assert.equal(f.disk.size,0)
})
test('progress reports completed records and pieces of a large record',async()=>{
  const f=fixture([row('caseMioLarge','x'.repeat(300000))]),progress=[]
  await readMioCloudRows(f.client,'account-a',{isAppKey,onProgress:p=>progress.push(p)})
  assert.ok(progress.some(p=>p.loaded===0&&p.characters>0));assert.equal(progress.at(-1).loaded,1)
})
test('a hung request is aborted and rejects instead of loading forever',async()=>{
  let signal
  const q={abortSignal(s){signal=s;return this},then(){}}
  await assert.rejects(cloudReadRequest(()=>q,{timeoutMs:5}),{code:'CLOUD_TIMEOUT'})
  assert.equal(signal.aborted,true)
})
test('account changes cancel stalled reads and ignore late old-account responses',async()=>{
  let release
  const f=fixture([row('caseMioPrivate','a-only'),{...row('caseMioPrivate','b-only'),user_id:'account-b'}],{hook:()=>new Promise(r=>{release=r})})
  const oldLoad=f.store.prepare('account-a');while(!release)await new Promise(r=>setImmediate(r))
  f.settings.hook=null;await f.store.prepare('account-b');await oldLoad
  assert.equal(f.store.storage.getItem('caseMioPrivate'),'b-only')
  release({status:200,data:[]});await new Promise(r=>setImmediate(r))
  assert.equal(f.store.storage.getItem('caseMioPrivate'),'b-only');assert.equal(f.writes.length,0)
})
test('permanent access failures are not retried',async()=>{
  const f=fixture([row('caseMioPrivate','secret')],{fail:403});await assert.rejects(load(f));assert.equal(f.calls.length,1)
})
test('malformed or truncated chunks never hydrate the workspace',async()=>{
  const f=fixture([row('caseMioImportant','original')],{corrupt:data=>data.map(r=>({...r,next_offset:r.next_offset+1}))})
  await assert.rejects(f.store.prepare('account-a'),/truncated|incomplete/)
  f.store.activate();assert.equal(f.store.status().phase,'error');assert.equal(f.store.records().length,0)
})
test('mid-read changes restart that record rather than combining different versions',async()=>{
  const f=fixture([row('caseMioLarge','a'.repeat(300000))]);let changed=false
  f.settings.hook=state=>{if(state.p_offset>0&&!changed){changed=true;f.rows[0].raw_value='b'.repeat(300000);f.rows[0].updated_at='new'} }
  assert.equal((await load(f))[0].raw_value,'b'.repeat(300000))
})

test('warm tab validates a fresh manifest and reads only changed or added records',async()=>{
 const f=fixture([row('caseMioA','saved'),row('caseMioB','new'),row('caseMioC','created')])
 const cachedRows=[{key:'caseMioA',raw_value:'saved',updated_at:'original'},{key:'caseMioB',raw_value:'old',updated_at:'old-version'},{key:'caseMioDeleted',raw_value:'must-not-return',updated_at:'original'}]
 const progress=[]
 const result=await readMioCloudRows(f.client,'account-a',{isAppKey,cachedRows,onProgress:p=>progress.push(p)})
 assert.equal(result.length,3);assert.equal(result.find(r=>r.key==='caseMioB').raw_value,'new')
 assert.ok(!result.some(r=>r.key==='caseMioDeleted'))
 assert.deepEqual(f.calls.filter(c=>c.rpc).flatMap(c=>c.p_keys).sort(),['caseMioB','caseMioC'])
 assert.equal(progress.at(-1).reused,1);assert.equal(f.writes.length,0)
})
test('a warm handoff never bypasses a denied cloud read',async()=>{
 const f=fixture([row('caseMioA','saved')],{fail:403})
 await assert.rejects(readMioCloudRows(f.client,'account-a',{isAppKey,cachedRows:[{key:'caseMioA',raw_value:'saved',updated_at:'original'}]}))
 assert.equal(f.writes.length,0)
})
test('cold reads have bounded parallelism rather than serial batches',async()=>{
 let active=0,peak=0
 const f=fixture(Array.from({length:32},(_,i)=>row('caseMioParallel'+i,String(i))),{hook:async()=>{active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,5));active--;return null}})
 assert.equal((await load(f)).length,32);assert.ok(peak>1&&peak<=4)
})
test('confirmed handoff records never include pending edits, pending inserts, deletes, or credentials',async()=>{
 const f=fixture([row('caseMioA','saved'),row('caseMioB','delete later')]);await f.store.prepare('account-a');f.store.activate()
 f.store.stage('caseMioA','not-saved');f.store.stage('caseMioNew','not-saved');f.store.stage('caseMioB',null,true)
 const records=f.store.confirmedRecords()
 assert.equal(records.find(r=>r.key==='caseMioA').raw_value,'saved')
 assert.equal(records.find(r=>r.key==='caseMioB').raw_value,'delete later')
 assert.ok(!records.some(r=>r.key==='caseMioNew'))
 await f.store.prepare(null);assert.deepEqual(f.store.confirmedRecords(),[])
})


test('faster cold start reassembles a production-sized workspace in fewer requests',async()=>{
  const rows=Array.from({length:244},(_,i)=>row('caseMioFixture'+String(i).padStart(3,'0'),'small'))
  const largeSizes=[4_900_000,4_100_000,3_200_000,2_700_000,2_000_000,1_900_000]
  for(const [index,length] of largeSizes.entries())rows.push(row('caseMioLarge'+index,String(index).repeat(length)))
  const before=fixture(rows),after=fixture(rows)
  const result=await load(after,{fastStartup:true})
  const baseline=await load(before)
  assert.deepEqual(result.sort((a,b)=>a.key.localeCompare(b.key)),baseline.sort((a,b)=>a.key.localeCompare(b.key)))
  const reads=f=>f.calls.filter(c=>c.rpc)
  assert.ok(reads(after).length<reads(before).length/2)
  assert.ok(reads(after).every(c=>c.p_keys.length<=32&&c.p_chunk_chars*c.p_keys.length<=524288))
  assert.equal(after.writes.length,0)
})

test('startup endpoint can roll out after the frontend',async()=>{
  const f=fixture([row('caseMioSaved','confirmed')],{hook:c=>c.rpc.endsWith('startup_chunks_v1')?
    {data:null,error:{code:'PGRST202'},status:404}:null})
  assert.equal((await load(f,{fastStartup:true}))[0].raw_value,'confirmed')
  assert.deepEqual(f.calls.filter(c=>c.rpc).map(c=>c.rpc),[
    'mio_cloud_state_read_startup_chunks_v1','mio_cloud_state_read_chunks_v297'])
})
