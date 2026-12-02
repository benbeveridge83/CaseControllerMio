import {chunkRows} from './cloud-chunk-fixture.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createMioCloudStore,isAppKey,isDisplayPreferenceKey,isNativeKey} from '../src/mioCloudStore.js'
import {transformMioCloudPersistence} from '../mio-v277-cloud-persistence.js'
function fixture(local={},initial=[]) {
 const disk=new Map(Object.entries(local)),rows=new Map(initial.map(r=>[r.user_id+'|'+r.key,{...r}])),recoveries=[]
 let clock=0
 const faults={read:false,write:false,batch:false,archive:false,readback:false},writes=[]
 const nativeStorage={getItem:k=>disk.get(k)??null,setItem(k,v){disk.set(k,v)},removeItem:k=>disk.delete(k),key:i=>[...disk.keys()][i]??null,get length(){return disk.size}}
 const client={from(table){
  const q={table,mode:'read',filters:[],start:0,end:Infinity,select(){return this},eq(k,v){this.filters.push(r=>r[k]===v);return this},neq(k,v){this.filters.push(r=>r[k]!==v);return this},in(k,v){this.filters.push(r=>v.includes(r[k]));return this},order(){return this},range(a,b){this.start=a;this.end=b;return this},insert(data){this.mode='insert';this.data=data;return this},upsert(data,options){this.mode='upsert';this.data=data;this.options=options;return this},then(resolve,reject){return Promise.resolve().then(()=>{
    if(table==='case_mio_user_state'){
      if(this.mode==='read'){if(faults.read)return{data:null,error:{message:'offline'}};return{data:[...rows.values()].filter(r=>this.filters.every(f=>f(r))).sort((a,b)=>a.key.localeCompare(b.key)).slice(this.start,this.end+1),error:null}}
      if(faults.batch&&!this.options?.ignoreDuplicates)return{error:{message:'batch failed'}}
      const confirmed=[];for(const r of this.data){const key=r.user_id+'|'+r.key;if(!this.options?.ignoreDuplicates||!rows.has(key))rows.set(key,{...r,updated_at:String(++clock)});confirmed.push(rows.get(key))}return{data:confirmed,error:null}
    }
    if(this.mode==='insert'){if(faults.archive)return{error:{message:'archive failed'}};const inserted=this.data.map(r=>({...r,id:String(++clock)}));recoveries.push(...inserted);return{data:inserted,error:null}}
    if(faults.readback)return{data:[],error:null}
    return{data:recoveries.filter(r=>this.filters.every(f=>f(r))),error:null}
  }).then(resolve,reject)}};return q
 },async rpc(name,p){if(name==='mio_cloud_state_read_chunks_v297'){if(faults.read)return{error:{message:'offline'}};return{data:chunkRows([...rows.values()],p),error:null}};writes.push(p);if(faults.write)return{error:{message:'offline'}}
   const key=p.p_user_id+'|'+p.p_key,old=rows.get(key)
   if(old?.raw_value===p.p_raw&&!p.p_delete)return{data:old,error:null}
   if(!!old!==p.p_expected_exists||(old&&old.updated_at!==p.p_expected_at))return{error:{code:'40001',message:'stale'}}
   if(p.p_delete){rows.delete(key);return{data:{key:p.p_key,deleted:true},error:null}}
   const row={user_id:p.p_user_id,key:p.p_key,raw_value:p.p_raw,updated_at:String(++clock)};rows.set(key,row);return{data:row,error:null}
 }}
 const store=createMioCloudStore({client,nativeStorage,delay:60000,origin:'https://test.invalid'})
 return{store,rows,disk,recoveries,faults,writes,client}
}
const row=(key,value,user='a')=>({user_id:user,key,raw_value:value,updated_at:'old'})
test('registers app keys and excludes authentication and local leases',()=>{
 for(const k of ['caseControllerDocuments','caseMioDraftingTemplates','matterColumnWidths','taskPriority:12'])assert.ok(isAppKey(k))
 for(const k of ['sb-test-auth-token','msal.account','caseMioSupabaseSessionV1','caseMioBackgroundLeaseV258:poll']){assert.ok(isNativeKey(k));assert.equal(isAppKey(k),false)}
 assert.equal(isAppKey('__mio_live_state_snapshot__'),false)
})
test('cloud is loaded before defaults; no browser mirroring',async()=>{
 const f=fixture({caseMioDraftingTemplates:'old local'},[row('caseMioDraftingTemplates','cloud')])
 await f.store.prepare('a');assert.equal(f.store.storage.getItem('caseMioDraftingTemplates'),'cloud')
 f.store.storage.setItem('caseMioDraftingTemplates','default');assert.equal(f.store.status().pending,0)
 f.store.activate();f.store.storage.setItem('caseMioDraftingTemplates','edited');assert.equal(await f.store.flushAll(),true)
 assert.equal(f.rows.get('a|caseMioDraftingTemplates').raw_value,'edited');assert.equal(f.disk.get('caseMioDraftingTemplates'),'old local')
})
test('failed reads do not enable defaults or writes',async()=>{
 const f=fixture();f.faults.read=true;await assert.rejects(f.store.prepare('a'));f.store.activate()
 assert.equal(await f.store.saveNow('caseMioTest','default'),false);assert.equal(f.writes.length,0)
})
test('failed saves remain pending only in RAM and retry',async()=>{
 const f=fixture();await f.store.prepare('a');f.store.activate();f.faults.write=true
 assert.equal(await f.store.saveNow('caseMioTest','important'),false);assert.equal(f.store.status().pending,1);assert.equal(f.disk.size,0)
 f.faults.write=false;assert.equal(await f.store.flushAll(),true);assert.equal(f.rows.get('a|caseMioTest').raw_value,'important')
})
test('migration archives and reads back before removing exact local values',async()=>{
 const f=fixture({caseMioTest:'older',caseMioMissing:'only local','sb-token':'secret'},[row('caseMioTest','newer')])
 await f.store.prepare('a');const result=await f.store.migrateLegacy()
 assert.equal(result.conflicts,1);assert.equal(f.rows.get('a|caseMioTest').raw_value,'newer');assert.equal(f.rows.get('a|caseMioMissing').raw_value,'only local')
 assert.equal(f.disk.size,1);assert.equal(f.disk.get('sb-token'),'secret');assert.equal(f.recoveries.length,2)
})
for(const failure of ['archive','readback'])test(`migration retains local data when ${failure} fails`,async()=>{
 const f=fixture({caseMioTest:'irreplaceable'});await f.store.prepare('a');f.faults[failure]=true
 await assert.rejects(f.store.migrateLegacy());assert.equal(f.disk.get('caseMioTest'),'irreplaceable')
})
test('account switch cannot save prior-account pending data into new account',async()=>{
 const f=fixture();await f.store.prepare('a');f.store.activate();f.store.stage('caseMioTest','account a')
 await f.store.prepare('b');f.store.activate();await f.store.flushAll();assert.equal(f.rows.has('b|caseMioTest'),false);assert.equal(f.store.status().pausedPending,1)
 await f.store.prepare('a');f.store.activate();await f.store.flushAll();assert.equal(f.rows.get('a|caseMioTest').raw_value,'account a')
})
test('stale edits cannot silently replace another tab',async()=>{
 const f=fixture({},[row('caseMioTest','original')]);await f.store.prepare('a');f.store.activate()
 f.rows.set('a|caseMioTest',{...row('caseMioTest','other tab'),updated_at:'new'})
 assert.equal(await f.store.saveNow('caseMioTest','my edit'),false);assert.equal(f.store.status().conflicts,1);assert.equal(f.rows.get('a|caseMioTest').raw_value,'other tab')
 assert.equal(await f.store.preservePending(),true);assert.equal(f.recoveries[0].raw_value,'my edit');assert.equal(f.rows.get('a|caseMioTest').raw_value,'other tab')
})
test('party scan batch saves all three records together and refreshes the cloud baseline',async()=>{
 const f=fixture();await f.store.prepare('a');f.store.activate()
 const entries=[['caseControllerMatterExtraInfo','{"matter":1}'],['caseControllerPeople','[{"name":"Andrea"}]'],['caseMioAttorneyDirectory','[]']].map(([key,value])=>({key,value}))
 f.faults.batch=true
 await assert.rejects(f.store.saveBatchNow(entries,{throwOnError:true}),error=>error?.message==='batch failed')
 assert.equal(f.rows.size,0);assert.equal(f.store.status().pending,0)
 f.faults.batch=false
 assert.equal(await f.store.saveBatchNow(entries,{throwOnError:true}),true)
 for(const entry of entries){assert.equal(f.rows.get('a|'+entry.key).raw_value,entry.value);assert.equal(f.store.storage.getItem(entry.key),entry.value)}
 assert.equal(f.store.status().pending,0)
})
test('party scan batch rejects a stale record before changing any record',async()=>{
 const f=fixture({},[row('caseControllerMatterExtraInfo','old')]);await f.store.prepare('a');f.store.activate()
 f.rows.set('a|caseControllerMatterExtraInfo',{...row('caseControllerMatterExtraInfo','other tab'),updated_at:'new'})
 await assert.rejects(f.store.saveBatchNow([{key:'caseControllerMatterExtraInfo',value:'mine'},{key:'caseControllerPeople',value:'[]'}],{throwOnError:true}),/Another tab/)
 assert.equal(f.rows.get('a|caseControllerMatterExtraInfo').raw_value,'other tab')
 assert.equal(f.rows.has('a|caseControllerPeople'),false)
})
test('latest edit wins serialized in-flight save and remains pending until acknowledged',async()=>{
 const f=fixture();await f.store.prepare('a');f.store.activate()
 let release;const normal=f.client.rpc;f.client.rpc=async(...args)=>{await new Promise(r=>{release=r});return normal(...args)}
 f.store.stage('caseMioTest','first');const flushing=f.store.flushAll();await new Promise(r=>setImmediate(r))
 f.store.stage('caseMioTest','second');release();await flushing;assert.equal(f.store.status().pending,1)
 f.client.rpc=normal;await f.store.flushAll();assert.equal(f.rows.get('a|caseMioTest').raw_value,'second')
})
test('cloud preload paginates beyond the first 250 rows',async()=>{
 const f=fixture({},Array.from({length:501},(_,i)=>row('caseMioTest'+String(i).padStart(4,'0'),String(i))))
 await f.store.prepare('a');assert.equal(f.store.records().length,501)
})
test('app snapshots never export auth, browser clears are prohibited',async()=>{
 const f=fixture({'sb-test-auth-token':'secret'},[row('caseMioTest','value')]);await f.store.prepare('a');f.store.activate()
 assert.deepEqual(f.store.snapshot(),{caseMioTest:'value'});assert.throws(()=>f.store.storage.clear())
 assert.throws(()=>f.store.storage.setItem('unregisteredData','value'));assert.equal(f.disk.size,1)
})
test('transform disables legacy persistence, dangerous clearing, and snapshot overwrite',()=>{
 const source=fs.readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8'),out=transformMioCloudPersistence(source)
 assert.ok(out.includes('const localStorage = mioStorage'));assert.ok(out.includes('mioCloudStore.saveNow'))
 assert.equal(out.includes('window.localStorage'),false);assert.equal(out.includes('localStorage.clear()'),false)
 assert.ok(out.includes('mioCloudStore.saveBatchNow(entries, options)'))
 assert.throws(()=>transformMioCloudPersistence('different app'))
})
test('remote change detection never replaces pending work and detects deletions',async()=>{
 const f=fixture({},[row('caseMioTest','original')]);await f.store.prepare('a');f.store.activate()
 assert.equal(await f.store.checkRemoteChanges(),false)
 f.rows.set('a|caseMioTest',{...row('caseMioTest','remote'),updated_at:'new'})
 f.store.stage('caseMioTest','local')
 assert.equal(await f.store.checkRemoteChanges(),true)
 assert.equal(f.store.storage.getItem('caseMioTest'),'local')
 assert.deepEqual(f.store.status().pendingKeys,['caseMioTest'])
 assert.equal(f.store.status().remoteChanged,true)
 assert.deepEqual(f.store.status().changedKeys,['caseMioTest'],'the changed record is named, never its value')
 f.rows.delete('a|caseMioTest');assert.equal(await f.store.checkRemoteChanges(),true)
 assert.deepEqual(f.store.status().changedKeys,['caseMioTest'],'a record deleted in another tab is also reported')
})
test('changed record names separate display preferences from case data',async()=>{
 const display='caseMioStickyFilter:serviceInboxFilter',business='caseMioServiceEmailRows'
 const f=fixture({},[row(display,'{"schema":1,"value":"all"}'),row(business,'[]')]);await f.store.prepare('a');f.store.activate()
 assert.equal(isDisplayPreferenceKey(display),true);assert.equal(isDisplayPreferenceKey(business),false)
 f.rows.set('a|'+display,{...row(display,'{"schema":1,"value":"mine"}'),updated_at:'new'})
 assert.equal(await f.store.checkRemoteChanges(),true)
 assert.deepEqual(f.store.status().changedKeys,[display])
 assert.equal(f.store.status().reloadRequired,false)
 f.rows.set('a|'+business,{...row(business,'[{"id":"new"}]'),updated_at:'newer'})
 assert.equal(await f.store.checkRemoteChanges(),true)
 assert.ok(f.store.status().changedKeys.includes(business))
})
test('conflict can be resolved to cloud only after the local edit is archived',async()=>{
 const f=fixture({},[row('caseMioTest','original')]);await f.store.prepare('a');f.store.activate()
 f.rows.set('a|caseMioTest',{...row('caseMioTest','remote'),updated_at:'new'})
 await f.store.saveNow('caseMioTest','local')
 f.faults.archive=true
 await assert.rejects(f.store.useCloudVersion('caseMioTest'))
 assert.equal(f.store.storage.getItem('caseMioTest'),'local');assert.equal(f.store.status().pending,1)
 f.faults.archive=false
 await f.store.useCloudVersion('caseMioTest')
 assert.equal(f.store.storage.getItem('caseMioTest'),'remote');assert.equal(f.store.status().pending,0)
 assert.equal(f.recoveries[0].raw_value,'local');assert.equal(f.rows.get('a|caseMioTest').raw_value,'remote')
 assert.throws(()=>f.store.stage('caseMioTest','stale React value'),/reload/i)
 assert.equal(await f.store.checkRemoteChanges(),true,'polling must retain the reload-required notice after cloud resolution')
 assert.equal(await f.store.saveNow('caseMioOther','independent edit'),true)
 assert.equal(f.store.status().remoteChanged,true)
})
test('rejected network promise appears as a save error and remains retryable',async()=>{
 const f=fixture();await f.store.prepare('a');f.store.activate()
 const rpc=f.client.rpc;f.client.rpc=async()=>{throw new Error('Network failed')}
 f.store.stage('caseMioTest','edit');assert.equal(await f.store.flushAll(),false)
 assert.match(f.store.status().error,/Network failed/)
 f.client.rpc=rpc;assert.equal(await f.store.flushAll(),true)
})
test('display preferences rebase but case data never silently overwrites another tab',async()=>{
 const key='caseMioChecklistStepsExpandedByRow'
 const f=fixture({},[row(key,'{"a":false,"b":false}')]);await f.store.prepare('a');f.store.activate()
 f.rows.set('a|'+key,{...row(key,'{"a":false,"b":true}'),updated_at:'new'})
 assert.equal(await f.store.saveNow(key,'{"a":true,"b":false}'),true)
 assert.deepEqual(JSON.parse(f.rows.get('a|'+key).raw_value),{a:true,b:true})
 assert.equal(f.store.status().pending,0)
})
test('two tabs merge independent display changes and independent record rows',async()=>{
 const key='caseMioChecklistStepsExpandedByRow',business='caseMioBillingEntries',shared='caseMioLitigationPlacements'
 const f=fixture({},[row(key,'{"a":false,"b":false}'),row(business,'[]'),row(shared,'[{"id":"p1","v":1}]')])
 const second=createMioCloudStore({client:f.client,nativeStorage:{length:0,key:()=>null,getItem:()=>null},delay:60000})
 await f.store.prepare('a');f.store.activate();await second.prepare('a');second.activate()
 assert.equal(await f.store.saveNow(key,'{"a":true,"b":false}'),true)
 assert.equal(await second.saveNow(key,'{"a":false,"b":true}'),true)
 assert.deepEqual(JSON.parse(f.rows.get('a|'+key).raw_value),{a:true,b:true})
 // Rows that only one tab added are merged, so neither tab is asked about the other's work.
 assert.equal(await f.store.saveNow(business,'[{"id":"first"}]'),true)
 assert.equal(await second.saveNow(business,'[{"id":"second"}]'),true)
 assert.deepEqual(JSON.parse(f.rows.get('a|'+business).raw_value).map(r=>r.id),['first','second'])
 assert.equal(second.status().pending,0)
 assert.equal(second.status().reloadRequired,true,'the merged record must be re-read before this window writes it again')
 assert.throws(()=>second.stage(business,'[{"id":"second"}]'),/reload/i)
 // The same row changing in both tabs is still a real conflict that must be answered.
 assert.equal(await f.store.saveNow(shared,'[{"id":"p1","v":2}]'),true)
 assert.equal(await second.saveNow(shared,'[{"id":"p1","v":3}]'),false)
 assert.equal(second.status().pending,1);assert.equal(second.status().conflicts,1)
 assert.equal(f.rows.get('a|'+shared).raw_value,'[{"id":"p1","v":2}]','the winning edit is untouched')
 assert.equal(second.storage.getItem(shared),'[{"id":"p1","v":3}]')
})
