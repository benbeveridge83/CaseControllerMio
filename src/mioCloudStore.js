import {readMioCloudRows,cloudReadRequest,MIO_CLOUD_MANIFEST_PAGE_SIZE} from './mioCloudRead.js'
import {rebaseFilterValue} from './mioStickyFilterValues.js'
import {repairMioCloudConflict,sameMioJsonValue} from './mioCloudConflictRepair.js'
// Explicit allowlist: never infer that a business record is safe to overwrite.
const displayKeys=new Set(['caseMioWithdrawalViewV305','caseMioChecklistStepsExpandedByRow','caseMioMatterStepsExpandedByRow','caseMioNeedToSetTocCollapsed','caseMioNeedToSetTocDock','caseMioNeedToSetPageTab','caseMioChecklistNeedToSetSortMode','caseMioChecklistViewMode','caseMioChecklistTimelineMonths','caseMioChecklistTimelineGroupBy','caseMioChecklistTimelineSettingsOpen','caseMioChecklistTimelineDetailsOpen','caseMioChecklistTimelineVisibleSettings','caseMioChecklistDayGridShowEmptyDays','caseMioChecklistDayGridRowHeight','caseMioOrderExpandedIds','visibleMatterColumns','matterColumnWidths'])
const isDisplayKey=key=>key.startsWith('caseMioStickyFilter:')||displayKeys.has(key)
// Display preferences rebase safely between tabs; case records require a reload.
// mioCloudSync uses this to avoid refreshing a window for a filter click elsewhere.
export const isDisplayPreferenceKey=key=>isDisplayKey(key)
const preferenceJson=value=>{try{return JSON.stringify(JSON.parse(value))}catch{return JSON.stringify(value)}}
// Supabase is durable storage; values awaiting acknowledgement exist only in RAM.
const otherKeys = new Set(['matterColumnWidths','matterExternalEfileUrl','matterPageFilterCaseStatus','matterPageFilterCaseType','matterPageFilterMatterStatus','matterPageSearch','serviceInboxFilter','serviceInboxFolderFilter','serviceInboxMailboxFilter','serviceInboxPhase','serviceInboxPreviewMode','serviceInboxRowDensity','serviceInboxSortMode','serviceInboxViewMode','showMatterStepsOnMatterPage','showUnpopulatedMatterStatuses','taskSubpartCompletions','visibleMatterColumns'])
export const isNativeKey = key => /^(sb-|msal\.|murski-auth-token$|caseMioSupabaseSessionV1$|caseMioBackgroundLeaseV258:)/i.test(key) || /supabase\.auth\.token|login\.windows\.net|microsoftonline|msal/i.test(key)
export const isAppKey = key => typeof key === 'string' && !isNativeKey(key) && (/^(caseMio|caseController)/.test(key) || otherKeys.has(key) || /^(taskTemplateSubparts|taskMarkReviewWhen|taskPriority):/.test(key))
const raw = row => row.raw_value != null ? String(row.raw_value) : typeof row.json_value === 'string' ? row.json_value : JSON.stringify(row.json_value ?? null)
export function createMioCloudStore({client, nativeStorage, origin='', delay=350, getCachedRows=async()=>[],coordinateLoad=(_id,load)=>load(),fastStartup=false}) {
  const listeners=new Set(), savedListeners=new Set(), accounts=new Map()
  let current=null, generation=0, version=0, notifying=false, loadController=null
  const notify=()=>{version++;if(!notifying){notifying=true;queueMicrotask(()=>{notifying=false;listeners.forEach(fn=>fn())})}}
  const nativeKeys=()=>{const out=[];for(let i=0;i<nativeStorage.length;i++){const key=nativeStorage.key(i);if(key)out.push(key)}return out}
  const check=s=>{if(current!==s)throw new Error('Account changed; this operation was stopped.')}
  const ready=()=>{if(current?.phase!=='ready')throw new Error('Cloud data is not ready. This change has not been saved.');return current}
  const status=()=>({owner:current?.id||'',phase:current?.phase||'signed-out',loadProgress:current?.loadProgress||null,pending:current?.pending.size||0,pendingKeys:[...(current?.pending.keys()||[])],conflictKeys:[...(current?.conflicts||[])],remoteChanged:!!current?.remoteChanged,changedKeys:[...(current?.changedKeys||[])],reloadRequired:!!current?.resolvedKeys?.size,error:current?.error||'',conflicts:current?.conflicts.size||0,pausedPending:[...accounts.values()].filter(s=>s!==current).reduce((n,s)=>n+s.pending.size,0)})
  async function checkRemoteChanges(){
    if(current?.phase!=='ready')return false
    const s=current,revision=s.savedRevision||0,remote=new Map()
    for(let offset=0;;offset+=MIO_CLOUD_MANIFEST_PAGE_SIZE){
      const rows=await cloudReadRequest(()=>client.from('case_mio_user_state').select('key,updated_at').eq('user_id',s.id).order('key').range(offset,offset+MIO_CLOUD_MANIFEST_PAGE_SIZE-1))
      check(s)
      for(const row of rows)if(isAppKey(row.key))remote.set(row.key,row.updated_at)
      if(rows.length<MIO_CLOUD_MANIFEST_PAGE_SIZE)break
    }
    if(s.phase!=='ready'||revision!==(s.savedRevision||0))return false
    const changed=[]
    for(const [key,at] of remote)if(s.baseline.get(key)?.updated_at!==at)changed.push(key)
    for(const key of s.baseline.keys())if(!remote.has(key))changed.push(key)
    // Names only: the status notice can distinguish records from preferences.
    const changedKeys=[...new Set([...changed,...(s.resolvedKeys||[])])]
    const remoteChanged=changedKeys.length>0
    if(remoteChanged!==!!s.remoteChanged||changedKeys.length!==(s.changedKeys?.length||0)||changedKeys.some((key,i)=>key!==s.changedKeys[i])){
      s.changedKeys=changedKeys;s.remoteChanged=remoteChanged;notify()
    }
    return remoteChanged
  }
  async function readKey(s,key){
    const rows=await readMioCloudRows(client,s.id,{isAppKey:k=>k===key})
    check(s);return rows[0]
  }
  async function read(id, options = {}) {
    const rows=await readMioCloudRows(client,id,{isAppKey,...options})
    return rows.map(row=>({...row,raw_value:raw(row)}))
  }
  async function prepare(id) {
    const ticket=++generation
    loadController?.abort()
    const controller=new AbortController();loadController=controller
    if(current){clearTimeout(current.timer);current.phase='paused'}
    current=null;notify()
    if(!id)return
    const s=accounts.get(id)||{id,values:new Map(),baseline:new Map(),pending:new Map(),conflicts:new Set(),tail:Promise.resolve(),error:'',phase:'loading'}
    accounts.set(id,s);current=s;s.phase='loading';s.loadProgress={phase:'listing',loaded:0,total:0};notify()
    try {
      await coordinateLoad(id,async()=>{
        const cachedRows=Promise.resolve().then(()=>getCachedRows(id,{signal:controller.signal})).catch(()=>[])
        const rows=await read(id,{cachedRows,fastStartup,signal:controller.signal,onProgress:progress=>{
          if(ticket===generation&&current===s){s.loadProgress=progress;notify()}
        }})
        if(ticket!==generation||current!==s)return
        // Only commit a complete read. Timeouts must not enable empty defaults.
        for(const key of s.values.keys())if(!s.pending.has(key)){s.values.delete(key);s.baseline.delete(key)}
        for(const row of rows)if(!s.pending.has(row.key)){s.values.set(row.key,row.raw_value);s.baseline.set(row.key,row)}
        s.phase='prepared';s.loadProgress=null;if(!s.pending.size)s.error='';notify()
      },{signal:controller.signal})
    } catch(error) {
      if(ticket!==generation||current!==s)return
      s.phase='error';s.error=error.message||String(error);notify();throw error
    }
  }
  const enqueue=(s,fn)=>{const p=s.tail.catch(()=>{}).then(fn);s.tail=p.catch(()=>{});return p}
  const schedule=s=>{clearTimeout(s.timer);s.timer=setTimeout(()=>{if(current===s&&s.phase==='ready')void flushAll()},delay);s.timer.unref?.()}
  function stage(key,value,deleting=false) {
    const s=current
    if(!s || !['ready','preserving'].includes(s.phase))throw new Error('Cloud data is not ready.')
    key=String(key)
    if(s.resolvedKeys?.has(key))throw new Error('Reload the workspace before editing an item resolved to its cloud version.')
    if(!isAppKey(key))throw new Error('Unregistered application storage key.')
    const text=deleting?null:String(value??'')
    if(deleting)s.values.delete(key);else s.values.set(key,text)
    const previous=s.pending.get(key)
    if(previous?.raw===text&&previous.deleting===deleting)return previous
    if(!previous&&(deleting?!s.baseline.has(key):s.baseline.get(key)?.raw_value===text))return null
    const change={raw:text,deleting};s.pending.set(key,change)
    notify()
    // A conflicted record must not re-arm the flush: its pending edit is already protected and
    // re-staging would only repeat the rejected write. The user resolves it via the status panel.
    if(!s.conflicts.has(key))schedule(s)
    return change
  }
  async function write(s,key,retry=0) {
    check(s)
    if(s.phase!=='ready')throw new Error('Cloud saving is paused.')
    const change=s.pending.get(key)
    if(!change)return
    if(s.conflicts.has(key))throw new Error('Another tab changed this record. Preserve the pending edit before reloading.')
    const old=s.baseline.get(key)
    const {data,error}=await client.rpc('mio_cloud_state_write_v277',{p_user_id:s.id,p_key:key,p_raw:change.raw,p_expected_at:old?.updated_at??null,p_expected_exists:!!old,p_delete:change.deleting,p_origin:origin})
    check(s)
    // A rejected write is repaired when the cloud already holds exactly the intended
    // value, or when both tabs only added records of their own. A genuine two-sided
    // edit keeps the pending value and the strict conflict notice.
    if(error&&['PT409','40001'].includes(error.code)&&retry<2){
      const remote=await readKey(s,key),pending=s.pending.get(key)
      if(pending===change){
        const repaired=repairMioCloudConflict({baselineRaw:old?old.raw_value:null,localRaw:pending.deleting?null:pending.raw,deleting:!!pending.deleting,remoteRaw:remote?remote.raw_value:null})
        if(repaired!==undefined){
          if(remote)s.baseline.set(key,remote);else s.baseline.delete(key)
          s.conflicts.delete(key)
          if(repaired===null){s.pending.delete(key);if(!s.pending.size)s.error='';notify();return}
          s.pending.set(key,{...pending,raw:repaired});s.values.set(key,repaired)
          // The merged value contains another tab's records that this window has not
          // loaded. Block stale component writes and let the refresh path re-read it.
          s.mergedKeys??=new Set();s.mergedKeys.add(key)
          s.resolvedKeys??=new Set();s.resolvedKeys.add(key);s.remoteChanged=true
          notify();return write(s,key,retry+1)
        }
      }
    }
    // PT409 is a permanent application-version conflict, not a retryable SQL serialization failure.
    // Keep legacy 40001 recognition while older servers/tabs finish rolling over.
    if(error&&['PT409','40001'].includes(error.code)&&isDisplayKey(key)&&!change.deleting&&retry<2){
      const remote=await readKey(s,key),pending=s.pending.get(key)
      if(pending&&!pending.deleting){
        const merged=rebaseFilterValue(old?preferenceJson(old.raw_value):null,preferenceJson(pending.raw),remote?preferenceJson(remote.raw_value):null)
        // JSON-backed preferences remain JSON; plain strings remain plain strings.
        let value=merged
        try{JSON.parse(pending.raw)}catch{value=JSON.parse(merged)}
        if(remote)s.baseline.set(key,remote);else s.baseline.delete(key)
        s.pending.set(key,{...pending,raw:value});s.values.set(key,value);notify()
        return write(s,key,retry+1)
      }
    }
    if(error){s.error=error.message||String(error);if(['PT409','40001'].includes(error.code))s.conflicts.add(key);notify();throw error}
    if(!data||(change.deleting?!data.deleted:data.raw_value!==change.raw)){
      s.error='Supabase did not acknowledge this value. Keep this tab open.';notify();throw new Error(s.error)
    }
    if(change.deleting)s.baseline.delete(key);else s.baseline.set(key,{...data,json_value:null})
    if(s.pending.get(key)===change)s.pending.delete(key)
    if(!s.pending.size)s.error=''
    s.savedRevision=(s.savedRevision||0)+1
    for(const fn of savedListeners){try{fn({owner:s.id,key})}catch{}}
    notify()
  }
  async function flushAll() {
    if(current?.phase!=='ready')return false
    const s=current;clearTimeout(s.timer)
    await enqueue(s,async()=>{for(const key of [...s.pending.keys()]){if(current!==s||s.phase!=='ready')break;try{await write(s,key)}catch(error){if(current===s){s.error=error.message||String(error);notify()}}}})
    return s.pending.size===0
  }
  async function saveNow(key,value,{throwOnError=false}={}) {
    try {
      const s=ready();const text=String(value??'');stage(key,text)
      await enqueue(s,()=>write(s,key))
      // A lossless merge keeps the caller's own rows inside the merged value, so a
      // merged key is not reported as a superseded edit. It is blocked from further
      // writes until the window reloads.
      if(s.pending.has(key)||(!isDisplayKey(key)&&s.baseline.get(key)?.raw_value!==text&&!sameMioJsonValue(s.baseline.get(key)?.raw_value,text)&&!s.mergedKeys?.has(key)))throw new Error('A newer edit superseded this save. Review the current value before continuing.')
      return true
    }catch(error){if(current?.phase==='ready'&&current.pending.has(key)){current.error=error.message||String(error);notify()}if(throwOnError)throw error;return false}
  }
  async function saveBatchNow(entries,{throwOnError=false}={}) {
    try {
      const s=ready()
      const changes=(Array.isArray(entries)?entries:[]).map(({key,value})=>({key:String(key),raw_value:String(value??'')}))
      if(!changes.length)return true
      if(new Set(changes.map(row=>row.key)).size!==changes.length||changes.some(row=>!isAppKey(row.key)))throw new Error('Invalid cloud save batch.')
      await enqueue(s,async()=>{
        check(s)
        if(s.phase!=='ready')throw new Error('Cloud saving is paused.')
        if(changes.some(row=>s.pending.has(row.key)||s.resolvedKeys?.has(row.key)))throw new Error('Another edit to these records is pending. Resolve the cloud-save notice before retrying.')
        const keys=changes.map(row=>row.key)
        const {data:remote,error:readError}=await client.from('case_mio_user_state').select('key,raw_value,updated_at').eq('user_id',s.id).in('key',keys)
        check(s)
        if(readError)throw readError
        for(const row of remote||[]){
          const prior=s.baseline.get(row.key)
          if((!prior||prior.updated_at!==row.updated_at)&&row.raw_value!==changes.find(change=>change.key===row.key)?.raw_value)throw new Error('Another tab changed these records. Reload before saving the scan.')
        }
        for(const change of changes)if(s.baseline.has(change.key)&&!(remote||[]).some(row=>row.key===change.key))throw new Error('Another tab changed these records. Reload before saving the scan.')
        const now=new Date().toISOString()
        const rows=changes.map(row=>{
          let json_value=null
          try{const parsed=JSON.parse(row.raw_value);if(typeof parsed!=='string')json_value=parsed}catch{}
          return {...row,json_value,user_id:s.id,origin,updated_at:now}
        })
        const {data:confirmed,error}=await client.from('case_mio_user_state').upsert(rows,{onConflict:'user_id,key'}).select('key,raw_value,updated_at')
        check(s)
        if(error)throw error
        if(!Array.isArray(confirmed)||changes.some(change=>!confirmed.some(row=>row.key===change.key&&row.raw_value===change.raw_value)))throw new Error('The cloud did not confirm every saved record. Reload and review the matter before retrying.')
        for(const row of confirmed){
          s.baseline.set(row.key,{...row,user_id:s.id})
          s.values.set(row.key,row.raw_value)
          s.savedRevision=(s.savedRevision||0)+1
          for(const fn of savedListeners){try{fn({owner:s.id,key:row.key})}catch{}}
        }
        notify()
      })
      return true
    }catch(error){if(throwOnError)throw error;return false}
  }
  const legacyEntries=()=>nativeKeys().filter(isAppKey).map(key=>({key,raw_value:nativeStorage.getItem(key)})).filter(r=>r.raw_value!=null)
  async function archive(rows,reason='legacy-browser') {
    const s=current;if(!s)throw new Error('Sign in before preserving browser data.');check(s)
    const payload=rows.filter(r=>isAppKey(r.key)).map(r=>({user_id:s.id,key:r.key,raw_value:String(r.raw_value),origin,reason}))
    if(!payload.length)return
    const {data,error}=await client.from('case_mio_browser_recovery').insert(payload).select('id,key')
    if(error)throw error
    if(data?.length!==payload.length)throw new Error('Recovery copy was incomplete. Browser records were retained.')
    const {data:verified,error:readError}=await client.from('case_mio_browser_recovery').select('id,user_id,key,raw_value').eq('user_id',s.id).in('id',data.map(r=>r.id))
    if(readError)throw readError
    for(const row of payload)if(!verified?.some(r=>r.user_id===s.id&&r.key===row.key&&r.raw_value===row.raw_value))throw new Error('Recovery read-back failed. Browser records were retained.')
    check(s)
  }
  async function migrateLegacy() {
    const s=current;if(s?.phase!=='prepared')throw new Error('Migration must finish before the workspace opens.')
    // The caller asks the user to confirm ownership because old keys were unscoped.
    const rows=legacyEntries();let removed=0,conflicts=0
    for(let i=0;i<rows.length;i+=8){
      const batch=rows.slice(i,i+8);await archive(batch);check(s)
      const missing=batch.filter(r=>!s.baseline.has(r.key))
      conflicts+=batch.filter(r=>s.baseline.has(r.key)&&s.baseline.get(r.key).raw_value!==r.raw_value).length
      if(missing.length){const {error}=await client.from('case_mio_user_state').upsert(missing.map(r=>({user_id:s.id,...r,json_value:null,origin,updated_at:new Date().toISOString()})),{onConflict:'user_id,key',ignoreDuplicates:true});if(error)throw error}
      check(s)
      for(const row of batch)if(nativeStorage.getItem(row.key)===row.raw_value){nativeStorage.removeItem(row.key);removed++}
    }
    const fresh=await read(s.id);check(s)
    for(const row of fresh)if(!s.pending.has(row.key)){s.values.set(row.key,row.raw_value);s.baseline.set(row.key,row)}
    notify();return{archived:rows.length,removed,conflicts,remaining:legacyEntries().length}
  }
  async function preservePending() {
    const s=ready();clearTimeout(s.timer);s.phase='preserving';notify()
    try {
      await s.tail;check(s)
      const entries=[...s.pending]
      for(let i=0;i<entries.length;i+=8)await archive(entries.slice(i,i+8).map(([key,change])=>({key,raw_value:change.deleting?JSON.stringify({mio_recovery_operation:'delete'}):change.raw})),'pending-edit')
      for(const [key,change] of entries)if(s.pending.get(key)===change){s.pending.delete(key);s.conflicts.delete(key)}
      notify();return !s.pending.size
    }finally{if(current===s){s.phase='ready';notify();if(s.pending.size)schedule(s)}}
  }
  async function useCloudVersion(key){
    const s=ready()
    return enqueue(s,async()=>{
      check(s);const change=s.pending.get(key)
      if(!change)return
      await archive([{key,raw_value:change.deleting?JSON.stringify({mio_recovery_operation:'delete'}):change.raw}],'use-cloud-version')
      const remote=await readKey(s,key)
      if(s.pending.get(key)!==change)throw new Error('You edited this item during recovery. The newer edit was kept; review it before continuing.')
      if(remote){s.values.set(key,remote.raw_value);s.baseline.set(key,remote)}else{s.values.delete(key);s.baseline.delete(key)}
      s.pending.delete(key);s.conflicts.delete(key);if(!s.pending.size)s.error=''
      s.resolvedKeys??=new Set();s.resolvedKeys.add(key)
      s.remoteChanged=true;notify()
    })
  }
  const storage={
    getItem(key){key=String(key);return isAppKey(key)?current?.values.get(key)??null:nativeStorage.getItem(key)},
    setItem(key,value){key=String(key);if(isAppKey(key)){if(['ready','preserving'].includes(current?.phase))stage(key,value);return}if(!isNativeKey(key))throw new Error('Application data cannot be written to browser storage.');nativeStorage.setItem(key,String(value))},
    removeItem(key){key=String(key);if(isAppKey(key)){if(['ready','preserving'].includes(current?.phase))stage(key,null,true);return}if(isNativeKey(key))nativeStorage.removeItem(key)},
    clear(){throw new Error('Bulk browser clearing is disabled. Preserve records in Supabase first.')},
    key(index){return [...new Set([...nativeKeys().filter(isNativeKey),...(current?.values.keys()||[])])][index]??null},
    get length(){return new Set([...nativeKeys().filter(isNativeKey),...(current?.values.keys()||[])]).size},
  }
  return {storage:new Proxy(storage,{ownKeys:()=>Array.from({length:storage.length},(_,i)=>storage.key(i)),getOwnPropertyDescriptor(target,key){if(storage.getItem(key)!=null)return{enumerable:true,configurable:true,value:storage.getItem(key)};return Object.getOwnPropertyDescriptor(target,key)}}),
    prepare,activate(){if(current?.phase==='prepared'){current.phase='ready';notify();if(current.pending.size)schedule(current)}},
    stage,saveNow,saveBatchNow,flushAll,archive,migrateLegacy,legacyEntries,preservePending,status,checkRemoteChanges,useCloudVersion,
    subscribeSaved(fn){savedListeners.add(fn);return()=>savedListeners.delete(fn)},
    // Deliberately excludes pending edits and credentials. Do not use records()
    // for tab handoff: that method includes unsaved working values.
    confirmedRecords:()=>['ready','prepared'].includes(current?.phase)?[...current.baseline.values()].filter(r=>isAppKey(r.key)&&typeof r.raw_value==='string').map(r=>({key:r.key,raw_value:r.raw_value,updated_at:r.updated_at})):[],
    records:()=>current?[...current.values].map(([key,raw_value])=>({...current.baseline.get(key),key,raw_value,json_value:null})):[],
    snapshot:()=>Object.fromEntries(current?.values||[]),
    subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},getVersion:()=>version,
  }
}
