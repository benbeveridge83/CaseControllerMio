// All external requests are intercepted. No real account or production write is used.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {chunkRows} from './cloud-chunk-fixture.js'
fs.mkdirSync('test-results',{recursive:true})
const browser=await chromium.launch({headless:true,executablePath:process.env.MIO_CHROMIUM_PATH})
const checkInteraction=process.env.MIO_TEST_INBOX_INTERACTION==='1'
const checkDeferredData=process.env.MIO_TEST_DEFERRED_DATA==='1'
const id='00000000-0000-4000-8000-000000000297',email=checkInteraction?'startup-test@beveridgelawfirm.com':'startup-test@example.invalid'
const user={id,email,aud:'authenticated',role:'authenticated',app_metadata:{provider:'email'},user_metadata:{},identities:[],created_at:new Date().toISOString()}
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url'),exp=Math.floor(Date.now()/1000)+3600
const session={access_token:`${b64({alg:'HS256',typ:'JWT'})}.${b64({sub:id,email,role:'authenticated',exp,aud:'authenticated'})}.test-signature`,refresh_token:'synthetic-test-token',expires_at:exp,expires_in:3600,token_type:'bearer',user}
async function open({loggedIn=false,legacy=false,failRead=false,large=false,initialHash=''}={}){
 const context=await browser.newContext({viewport:{width:1440,height:960}}),page=await context.newPage()
 const errors=[],reads=[],writes=[],archives=[],settings={failRead},states=new Map([['caseMioSnapshotGraphShowInvoicesV259',{key:'caseMioSnapshotGraphShowInvoicesV259',raw_value:'true',updated_at:'2026-09-05T00:00:00Z'}]])
 if(large){
  const sizes=process.env.MIO_TEST_PRODUCTION_SIZE==='1'?[4_900_000,4_100_000,3_200_000,2_700_000,2_000_000,1_900_000]:[3_500_000]
  const count=sizes.length>1?249:215
  for(let i=0;i<count;i++)states.set('caseMioFixture'+i,{key:'caseMioFixture'+i,raw_value:JSON.stringify(sizes[i]?'x'.repeat(sizes[i]):'fixture '+i),updated_at:'2026-09-05T00:00:00Z'})
 }
 const fakeMatters=checkInteraction?Array.from({length:400},(_,i)=>({id:'synthetic-matter-'+i,name:'Synthetic matter '+i,case_status:'Open',clients:{first_name:'Test',last_name:String(i)}})):checkDeferredData?[{id:'synthetic-matter',name:'Archive matter',case_status:'Open',clients:{first_name:'Test',last_name:'Client'}}]:[]
 const restStarts=new Map(),emailStarts=new Map()
 let clioReads=0
 if(checkInteraction){
  const stamp='2026-09-05T00:00:00Z'
  states.set('caseMioServiceEmailRows',{key:'caseMioServiceEmailRows',updated_at:stamp,raw_value:JSON.stringify(Array.from({length:90},(_,i)=>({
    id:'synthetic-inbox-'+i,subject:'Synthetic filing '+i,from_name:'Synthetic sender',from_email:'sender@example.invalid',
    mailbox_email:'service@example.invalid',source_id:'synthetic-source',status:'needs_review',action_group:'no_response',
    received_at:stamp,suggested_matter_id:'synthetic-matter-0',body_preview:'Test message',
  })))})
 }
 if(checkDeferredData){
  const stamp='2026-09-05T00:00:00Z'
  states.set('caseMioBillingEntries',{key:'caseMioBillingEntries',updated_at:stamp,raw_value:JSON.stringify(Array.from({length:120},(_,i)=>({
    id:'synthetic-billing-'+i,date:'2026-09-05',entry_type:'time',description:'Synthetic billing entry '+i,
    billing_time:'1',rate:100,amount:100,
  })))})
  states.set('caseMioServiceEmailRows',{key:'caseMioServiceEmailRows',updated_at:stamp,raw_value:JSON.stringify(Array.from({length:90},(_,i)=>({
    id:'synthetic-inbox-'+i,subject:'Synthetic accepted filing '+i,from_name:'Synthetic sender',
    mailbox_email:'service@example.invalid',source_id:'synthetic-source',status:'needs_review',action_group:'accepted',
    category_checked:'accepted',received_at:stamp,body_preview:'Test accepted filing',extracted_pdf_name:'test.pdf',
  })))})
 }
 page.on('pageerror',error=>errors.push(error.message))
 context.on('page',p=>p.on('pageerror',error=>errors.push(error.message)))
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url())
  const respond=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)})
  if(['127.0.0.1','localhost'].includes(url.hostname)){
   if(checkInteraction&&url.pathname==='/api/email/dashboard'){
    const action=url.searchParams.get('action')
    emailStarts.set(action,Date.now())
    await new Promise(resolve=>setTimeout(resolve,400))
    if(action==='status')return respond({accounts:[{accountEmail:'startup-test@beveridgelawfirm.com'}]})
    return respond({messages:[],folders:[],settings:{},resolutions:{}})
   }
   return url.pathname.startsWith('/api/')?respond({connected:false,data:[]}):route.continue()
  }
  if(!url.hostname.endsWith('.supabase.co'))return respond({})
  if(url.pathname.includes('/auth/v1/'))return respond(url.pathname.endsWith('/user')?user:session)
  const table=url.pathname.split('/').pop()
  const fastRead=table==='mio_cloud_state_read_startup_chunks_v1'
  if(fastRead||table==='mio_cloud_state_read_chunks_v297'){
    const limit=fastRead?524288:262144
    const p=request.postDataJSON();reads.push(p)
    assert.equal(p.p_user_id,id);assert.ok(p.p_keys.length<=(fastRead?32:4)&&p.p_chunk_chars*p.p_keys.length<=limit)
    if(settings.failRead)return respond({message:'Synthetic gateway timeout'},504)
    if(!fastRead&&large&&process.env.MIO_TEST_PRODUCTION_SIZE!=='1'&&p.p_keys.includes('caseMioFixture0')&&p.p_keys.length>1)return respond({message:'Synthetic grouped-read timeout'},504)
    const data=chunkRows([...states.values()].map(row=>({...row,user_id:id})),p,limit)
    assert.ok(data.reduce((n,row)=>n+Array.from(row.raw_value).length,0)<=limit)
    await new Promise(resolve=>setTimeout(resolve,large?Number(process.env.MIO_TEST_RECORD_DELAY_MS||12):0))
    return respond(data)
  }
  if(table==='mio_cloud_state_write_v277'){
    const p=request.postDataJSON();writes.push(p)
    const old=states.get(p.p_key)
    if(old?.raw_value!==p.p_raw&&(!!old!==p.p_expected_exists||(old&&old.updated_at!==p.p_expected_at)))return respond({code:'40001',message:'Synthetic stale write'},409)
    if(p.p_delete){states.delete(p.p_key);return respond({key:p.p_key,deleted:true})}
    const row={key:p.p_key,raw_value:p.p_raw,updated_at:new Date().toISOString()};states.set(p.p_key,row);return respond(row)
  }
  if(table==='case_mio_browser_recovery'){
    if(request.method()==='POST'){const data=request.postDataJSON().map((r,i)=>({...r,id:String(archives.length+i+1)}));archives.push(...data);return respond(data,201)}
    return respond(archives)
  }
  if(table==='case_mio_user_state'){
    if(settings.failRead&&request.method()==='GET')return respond({message:'Synthetic cloud read failure'},503)
    if(request.method()==='POST'){for(const row of request.postDataJSON())if(!states.has(row.key))states.set(row.key,row);return respond([],201)}
    let data=[...states.values()].sort((a,b)=>a.key.localeCompare(b.key));const key=url.searchParams.get('key')
    if(key?.startsWith('eq.'))data=data.filter(r=>r.key===key.slice(3))
    if(key?.startsWith('neq.'))data=data.filter(r=>r.key!==key.slice(4))
    const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||1000)
    data=data.slice(offset,offset+limit)
    const fields=(url.searchParams.get('select')||'*').split(',')
    if(large&&fields.includes('raw_value'))return respond({message:'Bulk reads are too large'},504)
    return respond(fields.includes('*')?data:data.map(row=>Object.fromEntries(fields.map(field=>[field,row[field]]))))
  }
  if(checkInteraction&&['matters','clients','courts','setting_options','document_ai_tag_rules','calendar_events','tasks'].includes(table)){
   if(!restStarts.has(table))restStarts.set(table,Date.now())
   await new Promise(resolve=>setTimeout(resolve,400))
   if(table==='matters')return respond(fakeMatters)
  }
  if(checkDeferredData&&table==='matters')return respond(fakeMatters)
  if(checkDeferredData&&table==='clio_financial_history'){
   clioReads++
   await new Promise(resolve=>setTimeout(resolve,300))
   return respond([{id:'synthetic-history-row',matter_id:'synthetic-matter',date:'2020-01-01',report_kind:'trust_transactions',description:'Synthetic imported trust row',amount:100,balance:100}])
  }
  if(table==='team_members'){
    const member={id:'synthetic-member',email,first_name:'Startup',last_name:'Test',is_active:true,page_access:[]}
    return respond(request.headers().accept?.includes('vnd.pgrst.object')?member:[member])
  }
  return respond(request.headers().accept?.includes('vnd.pgrst.object')?null:[])
 })
 await context.addInitScript(({session,loggedIn,legacy})=>{
  // The context also creates about:blank and opaque preview frames.
  if(location.origin!=='http://127.0.0.1:4173')return
  if(!sessionStorage.getItem('test-initialized')){
    if(loggedIn)localStorage.setItem('sb-vnnkxqpyndidnjbrbywz-auth-token',JSON.stringify(session))
    if(legacy){localStorage.setItem('caseMioSnapshotGraphShowInvoicesV259','false');localStorage.setItem('caseMioBrowserMigrationTestV277','synthetic-only')}
    sessionStorage.setItem('test-initialized','true')
  }
  window.__nativeAppWrites=[]
  const original=Storage.prototype.setItem
  Storage.prototype.setItem=function(key,value){if(this===window.localStorage&&/^(caseMio|caseController)/.test(key)&&!/^caseMio(BackgroundLeaseV258:|SupabaseSessionV1$)/.test(key))window.__nativeAppWrites.push(key);return original.call(this,key,value)}
 },{session,loggedIn,legacy})
 await page.goto('http://127.0.0.1:4173/'+initialHash,{waitUntil:'domcontentloaded'})
 return{context,page,errors,reads,writes,archives,states,settings,restStarts,emailStarts,getClioReads:()=>clioReads}
}
try{
 if(checkDeferredData){
  const start=Date.now(),f=await open({loggedIn:true,large:true,initialHash:'#billing'})
  const ready=page=>page.locator('[data-mio-cloud-phase="ready"]').waitFor({timeout:60000})
  await ready(f.page)
  await f.page.getByText('Page 1 of 3 · 120 entries',{exact:true}).waitFor()
  const billingMs=Date.now()-start
  const billingTable=f.page.getByRole('table').filter({has:f.page.getByRole('columnheader',{name:'Description',exact:true})}).first()
  assert.equal(await billingTable.locator('tbody tr').count(),51)
  await billingTable.getByText('$12000.00',{exact:true}).waitFor()
  await f.page.getByRole('button',{name:'Next',exact:true}).click()
  await f.page.getByText('Page 2 of 3 · 120 entries',{exact:true}).waitFor()
  const workflowStart=Date.now()
  const [workflowPage]=await Promise.all([
   f.context.waitForEvent('page'),
   f.page.evaluate(()=>{window.open(location.origin+'/#workflow','_blank','noopener,noreferrer')}),
  ])
  await ready(workflowPage)
  await workflowPage.getByRole('heading',{name:'Workflow',exact:true}).waitFor()
  const workflowMs=Date.now()-workflowStart
  assert.equal(f.getClioReads(),0)
  await f.page.getByRole('button',{name:'Clio Historical Import',exact:true}).click()
  await f.page.getByText('Historical archive rows: 1 (1 matched to matters)',{exact:true}).waitFor()
  assert.equal(f.getClioReads(),1)
  await f.page.getByRole('button',{name:'Firm Billing',exact:true}).click()
  await f.page.getByRole('button',{name:'Clio Historical Import',exact:true}).click()
  assert.equal(f.getClioReads(),1,'reopening archive should reuse the loaded rows')
  const accountingPage=await f.context.newPage()
  await accountingPage.goto('http://127.0.0.1:4173/#matter_dashboard:synthetic-matter?tab=accounting')
  await ready(accountingPage)
  await accountingPage.getByRole('heading',{name:'Matter accounting - trust and operating payments',exact:true}).waitFor()
  await accountingPage.getByRole('button',{name:'+ Record funds in',exact:true}).waitFor()
  await accountingPage.getByText('Synthetic imported trust row').first().waitFor()
  assert.equal(f.getClioReads(),2)
  const inbox=await f.context.newPage()
  await inbox.goto('http://127.0.0.1:4173/#service_inbox?phase=accepted')
  await ready(inbox)
  await inbox.getByRole('heading',{name:'Service Inbox',exact:true}).waitFor()
  await inbox.evaluate(()=>{
   window.__reviewPreparationPainted=false
   new MutationObserver(()=>{
    if(document.body.textContent.includes('Preparing emails for review…'))window.__reviewPreparationPainted=true
   }).observe(document.body,{subtree:true,childList:true})
  })
  const reviewStart=Date.now()
  await inbox.getByRole('button',{name:/open.*review window|open review window/i}).click()
  await inbox.getByRole('heading',{name:'Accepted e-filed document review',exact:true}).waitFor()
  const reviewMs=Date.now()-reviewStart
  assert.equal(await inbox.evaluate(()=>window.__reviewPreparationPainted),true)
  await inbox.getByLabel('Filed by party').waitFor()
  assert.deepEqual(f.errors,[])
  console.log(JSON.stringify({test:'Billing, Workflow, Clio archive, and Service Inbox review',billingMs,workflowMs,reviewMs,clioReads:f.getClioReads()}))
  await f.context.close()
 }else if(checkInteraction){
  const f=await open({loggedIn:true,large:true})
  const ready=page=>page.locator('[data-mio-cloud-phase="ready"]').waitFor({timeout:60000})
  await ready(f.page)
  const start=Date.now(),service=await f.context.newPage()
  await service.goto('http://127.0.0.1:4173/#service_inbox')
  await ready(service)
  await service.getByRole('heading',{name:'Service Inbox',exact:true}).waitFor()
  const serviceMs=Date.now()-start
  const optionCount=await service.locator('tbody select option').count()
  if(process.env.MIO_TEST_BASELINE!=='1'){
   const next=service.getByRole('button',{name:/next page$/i}).first()
   await next.waitFor()
   const rowSelect=service.getByRole('combobox',{name:'Matched matter'}).first()
   assert.equal(await rowSelect.locator('option').count(),2)
   await rowSelect.focus()
   assert.equal(await rowSelect.locator('option').count(),401)
   await rowSelect.selectOption('synthetic-matter-399')
   await rowSelect.blur()
   assert.equal(await rowSelect.inputValue(),'synthetic-matter-399')
   assert.equal(await rowSelect.locator('option').count(),2)
   const clickStart=Date.now()
   await next.click()
   await service.getByText('Page 2 of 4',{exact:true}).waitFor()
   console.log(JSON.stringify({test:'Service Inbox queue paging',clickMs:Date.now()-clickStart,optionCount}))
   await service.getByRole('button',{name:/previous page$/i}).first().click()
   assert.equal(await rowSelect.inputValue(),'synthetic-matter-399')
  }
  const emailStart=Date.now(),dashboard=await f.context.newPage()
  await dashboard.goto('http://127.0.0.1:4173/#email')
  await dashboard.getByRole('heading',{name:'Email Dashboard',exact:true}).waitFor({timeout:60000})
  await dashboard.getByRole('button',{name:'Refresh emails',exact:true}).waitFor()
  await dashboard.waitForFunction(()=>!document.querySelector('.mio-email-loading'))
  const restSpread=Math.max(...f.restStarts.values())-Math.min(...f.restStarts.values())
  const emailSpread=Math.max(...f.emailStarts.values())-Math.min(...f.emailStarts.values())
  assert.equal(f.restStarts.size,7)
  assert.equal(f.emailStarts.size,5)
  if(process.env.MIO_TEST_BASELINE!=='1'){
   assert.ok(restSpread<390,'workspace queries still start in separate waves')
   assert.ok(emailSpread<390,'email queries still wait for an independent request')
  }
  assert.deepEqual(f.errors,[])
  console.log(JSON.stringify({test:'Service Inbox and Email Dashboard',serviceMs,emailMs:Date.now()-emailStart,optionCount,restSpread,emailSpread}))
  await f.context.close()
 }else if(process.env.MIO_TEST_SIMULTANEOUS_TABS==='1'){
  const start=Date.now(),f=await open({loggedIn:true,large:true})
  const extras=await Promise.all(Array.from({length:5},()=>f.context.newPage()))
  await Promise.all(extras.map(page=>page.goto('http://127.0.0.1:4173/#matters',{waitUntil:'domcontentloaded'})))
  const tabs=[f.page,...extras]
  await Promise.all(tabs.map(page=>page.locator('[data-mio-cloud-phase="ready"]').waitFor({timeout:90000})))
  assert.ok(f.reads.length<100,'simultaneous tabs should reuse the first tab’s confirmed records')
  console.log(JSON.stringify({test:'six simultaneous tabs',readyMs:Date.now()-start,recordReadRequests:f.reads.length}))
  assert.deepEqual(f.errors,[])
  await f.context.close()
 }else{
 const started=Date.now(),f=await open({loggedIn:true,large:true})
 await f.page.locator('[data-mio-cloud-phase="ready"][data-mio-cloud-pending="0"]').waitFor({timeout:90000})
 await f.page.waitForTimeout(600)
 const coldMs=Date.now()-started,coldReads=f.reads.length
 // Add/change/delete on the server after the first tab loaded. Its RAM is stale.
 f.states.set('caseMioFixtureNew',{key:'caseMioFixtureNew',raw_value:'"new record"',updated_at:'2026-09-06T12:00:00Z'})
 f.states.set('caseMioFixture2',{key:'caseMioFixture2',raw_value:'"changed record"',updated_at:'2026-09-06T12:00:01Z'})
 f.states.delete('caseMioFixture1')
 const before=f.reads.length,warmStart=Date.now(),second=await f.context.newPage()
 await second.goto('http://127.0.0.1:4173/#service_inbox',{waitUntil:'domcontentloaded'})
 await second.locator('[data-mio-cloud-phase="ready"][data-mio-cloud-pending="0"]').waitFor({timeout:45000})
 const warmMs=Date.now()-warmStart,reads=f.reads.slice(before)
 assert.ok(reads.length<=4,`Warm tab reloaded too many groups: ${reads.length}`)
 assert.ok(!reads.some(p=>p.p_keys.includes('caseMioFixture0')),'Large unchanged record was downloaded again')
 assert.ok(reads.some(p=>p.p_keys.includes('caseMioFixture2')),'Changed server record was not refreshed')
 assert.ok(reads.some(p=>p.p_keys.includes('caseMioFixtureNew')),'New server record was not fetched')
 const workflowStart=Date.now(),beforeWorkflow=f.reads.length
 const [workflowPage]=await Promise.all([
  f.context.waitForEvent('page'),
  f.page.evaluate(()=>{window.open(location.origin+'/#workflow','_blank','noopener,noreferrer')}),
 ])
 await workflowPage.locator('[data-mio-cloud-phase="ready"][data-mio-cloud-pending="0"]').waitFor({timeout:45000})
 const workflowMs=Date.now()-workflowStart,workflowReads=f.reads.length-beforeWorkflow
 assert.ok(workflowReads<=4,'Opening Workflow must reuse records from existing tabs')
 await workflowPage.close()
 const beforeNavigation=f.reads.length
 await second.evaluate(()=>{location.hash='documents'})
 await second.waitForTimeout(500)
 assert.equal(f.reads.length,beforeNavigation,'Navigation restarted cloud hydration')
 assert.deepEqual(f.errors,[])
 assert.deepEqual(await second.evaluate(()=>window.__nativeAppWrites),[])
 await second.screenshot({path:'test-results/cloud-warm-tab.png'})
 console.log(JSON.stringify({test:'cold and warm new-window startup',coldMs,warmMs,workflowMs,workflowReads,coldReadRequests:coldReads,warmReadRequests:reads.length,largeRecordReused:true,serverChangesValidated:true,caseDataDiskWrites:0}))
 // Verify the real bundled runtime, not an imported substitute.
 await second.bringToFront()
 assert.equal(await second.getByLabel('Cloud save status').count(),0,'saved state must not obscure the page')
 f.states.set('caseMioFixtureNew',{key:'caseMioFixtureNew',raw_value:'"cross-tab update"',updated_at:'2026-09-07T12:00:00Z'})
 let reloads=0
 second.on('load',()=>reloads++)
 await f.page.evaluate(owner=>{const c=new BroadcastChannel('mio-cloud-saved-v320');c.postMessage({type:'saved',owner});c.close()},id)
 await second.getByRole('button',{name:'Refresh saved data',exact:true}).waitFor({timeout:10000})
 second.once('dialog',dialog=>dialog.accept())
 await second.getByRole('button',{name:'Refresh saved data',exact:true}).click()
 await second.locator('[data-mio-cloud-phase="ready"][data-mio-cloud-pending="0"]').waitFor({timeout:45000})
 await second.evaluate(()=>{const field=document.createElement('textarea');field.id='draft-regression';document.body.append(field)})
 await second.locator('#draft-regression').fill('Important unsaved draft')
 await second.locator('#draft-regression').blur()
 f.states.set('caseMioFixtureNew',{key:'caseMioFixtureNew',raw_value:'"another update"',updated_at:'2026-09-08T12:00:00Z'})
 await f.page.evaluate(owner=>{const c=new BroadcastChannel('mio-cloud-saved-v320');c.postMessage({type:'saved',owner});c.close()},id)
 await second.getByRole('button',{name:'Refresh saved data',exact:true}).waitFor({timeout:10000})
 assert.equal(await second.locator('#draft-regression').inputValue(),'Important unsaved draft')
 assert.equal(reloads,1,'only the confirmed user refresh may reload the page')
 assert.deepEqual(f.errors,[])
 console.log('PASS: manual refresh, no saved banner, and typed-draft protection in the bundled app')
 await f.context.close()
 }
}finally{await browser.close()}
