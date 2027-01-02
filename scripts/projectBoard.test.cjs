const assert=require('node:assert/strict')
class Element {
 textContent=""; children=[]; isConnected=true
 append(x){this.children.push(x)}
 replaceChildren(){this.children=[]}
 setAttribute(){}
 getAttribute(){return 'owner'}
 attachShadow(){return this}
 nodes={}
 querySelector(k){return this.nodes[k]??=new Element()}
 showModal(){this.open=true}
 close(){this.open=false}
 all(){return [this,...this.children.flatMap(x=>x.all())]}
}
global.HTMLElement=Element
global.document={createElement:()=>new Element()}
global.customElements={define:(k,c)=>global.Desk=c}
let data
const writes=[]
global.localStorage={getItem:()=>data,setItem:(k,v)=>data=v}
global.supabase={from:()=>({
 eq(k,v){if(k==='revision')this.rev=v;if(k==='owner_id')this.owner=v;return this},select(){return this},
 maybeSingle(){assert.equal(this.owner,'owner');return {data:structuredClone(data)}},
 insert(p){this.p=p;return this},update(p){this.p=p;return this},
 single(){
   assert.equal(this.owner??this.p.owner_id,'owner')
   writes.push({revision:this.rev,patch:structuredClone(this.p)})
   if(data?.revision!==this.rev)return {error:true}
   data=structuredClone(this.p)
   return {data}
 }
})}
const tick=()=>new Promise(r=>setImmediate(r))
require('node:test')('dashboard state checks',async()=>{
const {isReadableProject,projectJobs,checkHold}=await import('../src/projectRecord.mjs')
eval(require('fs').readFileSync('src/aiProjects.js','utf8').split('\n').filter(line=>!line.startsWith('import ')).join('\n'))
const d=new Desk()
d.querySelector('#open').textContent='AI Projects'
d.connectedCallback()
const open=()=>d.nodes['#open'].onclick()
await tick();await open()
const a=d.nodes.article
function discardAndClose(){
 d.nodes['header button'].onclick()
 assert.equal(d.nodes['#discard'].open,true)
 d.nodes['#leave'].onclick()
 assert.equal(d.nodes['#discard'].open,false)
 assert.equal(d.nodes.dialog.open,false)
}
let file=a.all().find(x=>x.type==='file')
file.files=[{text:async()=>'{}'}]
await file.onchange()
assert(!data)
file.files=[{text:async()=>JSON.stringify({type:'cline-local-v1',input:'A'.repeat(20),echo:'A'.repeat(20),reverse:'A'.repeat(20),at:new Date().toISOString(),resumed:true})}]
await file.onchange()
await tick();await open()
assert(a.all().some(x=>x.textContent.startsWith('66%')))
a.all().find(x=>x.textContent==='Reopen').onclick()
await tick();assert.equal(Object.keys(data.projects[0].proof).length,1)
d.nodes.nav.children[2].onclick()
let ask=a.all().find(x=>x.children[0]?.placeholder==="Open question");ask.children[0].value="Which?";ask.onsubmit({preventDefault(){}});await tick()
let form=a.all().find(x=>x.children[0]?.placeholder==='Record decision')
form.children[0].value='Example'
form.onsubmit({preventDefault(){}})
await tick();await open()
d.nodes.nav.children[2].onclick()
assert(a.all().some(x=>x.textContent.includes('Example')))
data.revision='concurrent'
form=a.all().find(x=>x.children[0]?.placeholder==='Open question')
form.children[0].value='stale'
form.onsubmit({preventDefault(){}})
await tick()
assert.equal(d.nodes['header span'].textContent,'Save unconfirmed')
assert(!data.projects[1].question)
// A previously verified echo should not prevent importing a restart receipt.
const bridge=structuredClone(data.projects[0])
const other=structuredClone(data.projects[1])
const input='1234567890ABCDEF1234'
const receipt={type:'cline-local-v1',input,echo:input,reverse:[...input].reverse().join(''),at:new Date().toISOString(),resumed:true}
const importer=()=>a.all().find(x=>x.type==='file')
const choose=async r=>{
 const el=importer()
 assert.ok(el,'expected a receipt importer')
 el.files=[{text:async()=>JSON.stringify(r)}]
 await el.onchange()
 await tick()
}
bridge.proof={0:'Verified echo',1:'Verified follow-up'}
data.projects=[other,bridge]
await open()
assert.equal(importer(),undefined)
d.nodes.nav.children[2].onclick()
const saved=structuredClone(data)
const stale=importer()
let finishRead
stale.files=[{text:()=>new Promise(resolve=>{finishRead=resolve})}]
const pending=stale.onchange()
d.nodes.nav.children[1].onclick()
finishRead(JSON.stringify(receipt))
await pending
assert.deepEqual(data,saved)
d.nodes.nav.children[2].onclick()
// A newer selection supersedes the pending read even when the new file
// is invalid. Neither stale successes nor stale errors should affect the UI.
{
 const pick=importer()
 const deferred=()=>{
  let finish
  pick.files=[{text:()=>new Promise(resolve=>{finish=resolve})}]
  const done=pick.onchange()
  return async value=>{finish(value);await done}
 }
 const before=writes.length
 const older=deferred()
 const newer=deferred()
 await older(JSON.stringify(receipt))
 assert.equal(writes.length,before,'superseded receipt wrote proof')
 await newer('{}')
 assert.deepEqual(data,saved)
 const failures=()=>a.all().filter(x=>x.textContent.startsWith('Invalid pilot receipt')).length
 assert.equal(failures(),1)
 const staleError=deferred()
 await choose({...receipt,resumed:false})
 await staleError('broken')
 assert.equal(failures(),0)
 assert.ok(a.all().some(x=>x.textContent.startsWith("Restart recovery requires")))
 const staleSuccess=deferred()
 await choose({})
 await staleSuccess(JSON.stringify(receipt))
 assert.equal(writes.length,before)
 assert.equal(failures(),1)
 assert.ok(!a.all().some(x=>x.textContent.startsWith("Restart recovery requires")))
}
await choose({...receipt,resumed:'true'})
await choose({...receipt,reverse:input})
assert.deepEqual(data,saved)
await choose(receipt)
assert.equal(data.projects[1].proof[0],bridge.proof[0])
assert.equal(data.projects[1].proof[1],bridge.proof[1])
assert.match(data.projects[1].proof[2],/Resumed/)
assert.match(data.projects[1].history[0],/Test restart recovery/)
assert.equal(importer(),undefined)
assert.deepEqual(data.projects[0],other)
const verified=structuredClone(data.projects[1])
delete verified.proof[0]
data.projects=[verified]
await open()
await choose({...receipt,at:'2026-12-01T00:00:00.000Z'})
assert.equal(data.projects[0].proof[2],verified.proof[2])
assert.ok(data.projects[0].proof[0])

// Malformed restart flags must not award even partial evidence on first import.
{
 const fresh={...bridge,proof:{},history:[]}
 data.projects=[fresh]
 await open()
 const before=writes.length
 const initial=structuredClone(data)
 for(const resumed of ['true','false',null,1,{},[]]){
   await choose({...receipt,resumed})
   assert.equal(writes.length,before)
   assert.deepEqual(data,initial)
   assert.ok(a.all().some(x=>x.textContent.includes('restart flag')))
 }
 const pick=importer()
 pick.files=[{size:2049,text:()=>assert.fail('oversized receipt read')}]
 await pick.onchange()
 assert.ok(a.all().some(x=>x.textContent.includes('2 KB')))
 await choose({...receipt,reverse:'UNTRUSTED_VALUE'})
 assert.ok(a.all().some(x=>x.textContent.includes('echo or reversal')))
 assert.ok(!a.all().some(x=>/UNTRUSTED_VALUE|2 KB/.test(x.textContent)))
 assert.equal(writes.length,before)
 // Earlier v1 receipts can verify echo only.
 for(const resumed of [false,undefined]){
   data.projects=[structuredClone(fresh)]
   await open()
   await choose({...receipt,resumed})
   assert.deepEqual(Object.keys(data.projects[0].proof),['0'])
   assert.ok(importer())
 }
}

// The receipt must match by milestone even if the order changes.
data.projects=[{...bridge,proof:{1:'Echo'},steps:[bridge.steps[2],bridge.steps[0],bridge.steps[1]]}]
await open()
await choose(receipt)
assert.match(data.projects[0].proof[0],/Resumed/)
assert.equal(data.projects[0].proof[1],'Echo')
assert.equal(data.projects[0].proof[2],undefined)
for(const projects of [
 [{...bridge,name:'Other',proof:{}}],
 [{...bridge,paused:true}],
 [{...bridge,question:'Waiting'}],
 [bridge,structuredClone(bridge)],
 [{...bridge,steps:[...bridge.steps,'Test restart recovery']}]
]){
 data.projects=projects
 await open()
 assert.equal(importer(),undefined)
}
// Opening follows the same ranking as the navigation, without reordering storage.
const dashboard={name:'Mio project dashboard',priority:true,steps:['First','Second'],
 proof:{0:'checked',1:'',99:'orphan'},history:[]}
const selected=()=>a.children[1].textContent
data.projects=[bridge,dashboard]
const before=structuredClone(data)
await open()
assert.equal(selected(),dashboard.name)
assert.ok(a.all().some(x=>x.textContent.endsWith('50% · 1/2')))
assert.equal(a.all().find(x=>x.max===2).value,1)
assert.deepEqual(data,before)
d.nodes.nav.children[2].onclick()
assert.equal(selected(),bridge.name)
const late=importer()
late.files=[{text:()=>new Promise(resolve=>{finishRead=resolve})}]
const reading=late.onchange()
d.nodes['header button'].onclick()
finishRead(JSON.stringify(receipt))
await reading
assert.deepEqual(data,before)
// With a draft, Close and Escape leave the board open behind a second
// dialog. A late file read must not commit there or after Keep editing.
for(const keepFirst of [false,true]){
 data=structuredClone(before)
 await open()
 d.nodes.nav.children[2].onclick()
 const note=a.all().find(x=>x.placeholder==='Work note')
 note.value='Private draft'
 note.oninput()
 const pick=importer()
 pick.files=[{text:()=>new Promise(resolve=>{finishRead=resolve})}]
 const done=pick.onchange()
 const count=writes.length
 if(keepFirst)d.nodes.dialog.oncancel({preventDefault(){}})
 else d.nodes['header button'].onclick()
 assert.equal(d.nodes['#discard'].open,true)
 if(keepFirst)d.nodes['#keep'].onclick()
 finishRead(JSON.stringify(receipt))
 await done
 assert.equal(writes.length,count,'receipt saved after close request')
 assert.deepEqual(data,before)
 assert.ok(a.all().some(x=>x.textContent.includes('Receipt check canceled')))
 if(keepFirst){
   assert.equal(note.value,'Private draft')
   await choose(receipt)
   assert.equal(writes.length,count+1)
   assert.match(data.projects[0].proof[2],/Resumed/)
   assert.deepEqual(data.projects[1],before.projects[1])
   assert.doesNotMatch(JSON.stringify(writes.at(-1)),/Private draft/)
   discardAndClose()
 }else d.nodes['#leave'].onclick()
}
data=structuredClone(before)
data.projects=[dashboard,{...bridge,question:'Waiting'}]
await open()
assert.equal(selected(),bridge.name)
assert.equal(importer(),undefined)
data.projects=[{...dashboard,paused:true},bridge]
await open()
assert.equal(selected(),bridge.name)
a.all().find(x=>x.textContent==='Pause').onclick()
await tick()
assert.equal(selected(),bridge.name)
assert.equal(data.projects[1].paused,true)
assert.deepEqual(data.projects[0],{...dashboard,paused:true})
// Malformed evidence cannot grant progress or be overwritten by an import.
for(const value of ['  ',true,{},[],null,0]){
 data.projects=[{...bridge,proof:{0:value,1:'checked'}}]
 const original=structuredClone(data)
 await open()
 assert.equal(a.all().find(x=>x.max===3).value,1)
 assert.ok(a.all().some(x=>x.textContent==='Invalid evidence · '+bridge.steps[0]))
 assert.equal(importer(),undefined)
 assert.deepEqual(data,original)
 a.all().find(x=>x.textContent==='Clear invalid evidence').onclick()
 await tick()
 assert.deepEqual(data.projects[0].proof,{1:'checked'})
 assert.ok(importer())
}
data.projects=[{...bridge,proof:{2:{}}}]
await open()
assert.equal(importer(),undefined)
// A broken record must not hide the queue or shift the index of a valid edit.
for(const broken of [null,{...bridge,proof:null},{...bridge,history:{}},
 {...bridge,steps:[{}]},{...bridge,proof:[]},{...bridge,question:true},
 {...bridge,priority:'false'},{...bridge,history:[{toString:null}]}]){
 data.projects=[structuredClone(broken),dashboard,bridge]
 const original=structuredClone(data)
 await open()
 assert.match(d.nodes['header span'].textContent,/1 unavailable/)
 assert.equal(selected(),dashboard.name)
 assert.deepEqual(data,original)
 d.nodes.nav.children[2].onclick()
 assert.equal(selected(),bridge.name)
 // Even a broken duplicate must prevent receipt assignment.
 assert.equal(!!importer(),broken?.name!==bridge.name)
 a.all().find(x=>x.textContent==='Pause').onclick()
 await tick()
 assert.deepEqual(data.projects.slice(0,2),original.projects.slice(0,2))
 assert.equal(data.projects[2].paused,true)
 assert.match(data.projects[2].history[0],/Paused/)
}
for(const invalid of [[null],[],{}]){
 data.projects=invalid
 const original=structuredClone(data)
 await open()
 assert.equal(d.nodes['header span'].textContent,'Board needs review')
 assert.equal(d.nodes.nav.children.length,0)
 assert.equal(importer(),undefined)
 assert.deepEqual(data,original)
}
// A decision and hold must be one guarded save. The runner must see the hold
// even though the question has been answered.
const {run}=await import('./projectRunner.mjs')
const waiting={...dashboard,steps:['Check dashboard syntax'],proof:{},question:'Retry now?'}
const decisionForm=()=>a.all().find(x=>x.children[0]?.placeholder==='Record decision')
async function answer(caption,value){
 const f=decisionForm()
 const submitter=f.children.find(x=>x.textContent===caption)
 assert.ok(submitter,caption)
 f.children[0].value=value
 f.onsubmit({preventDefault(){},submitter})
 await tick()
}
// Unsubmitted decisions stay with their project while reviewing the queue.
// Even identical questions and names must not share a draft or persist it.
{
 const type=value=>{
   const field=decisionForm().children[0]
   field.value=value
   field.oninput?.()
 }
 const value=()=>decisionForm().children[0].value??''
 const select=i=>d.nodes.nav.children[i+1].onclick()
 data.projects=[structuredClone(waiting),structuredClone(waiting)]
 await open()
 const start=writes.length
 type('First draft')
 select(1)
 assert.equal(value(),'')
 type('Second draft')
 select(0)
 assert.equal(value(),'First draft')
 assert.equal(writes.length,start)
 a.all().find(x=>x.textContent==='Pause').onclick()
 await tick()
 assert.equal(value(),'First draft')
 assert.equal(writes.length,start+1)
 assert.doesNotMatch(JSON.stringify(writes.at(-1)),/First draft|Second draft/)
 assert.equal(data.projects[0].question,waiting.question)
 assert.equal(data.projects[0].paused,true)
 select(1)
 assert.equal(value(),'Second draft')
 type('')
 select(0)
 select(1)
 assert.equal(value(),'')
 // A draft in a different project protects both Escape and Close.
 let cancelled=false
 d.nodes.dialog.oncancel({preventDefault(){cancelled=true}})
 assert.ok(cancelled)
 assert.equal(d.nodes['#discard'].open,true)
 d.nodes['#keep'].onclick()
 assert.equal(d.nodes['#discard'].open,false)
 assert.equal(d.nodes.dialog.open,true)
 select(0)
 assert.equal(value(),'First draft')
 type('')
 d.nodes['header button'].onclick()
 assert.equal(d.nodes.dialog.open,false,'clearing the last draft lets Close work normally')
 await open()
 type('Discard on reload')
 discardAndClose()
 await open()
 assert.equal(value(),'')
 select(1)
 assert.equal(value(),'')
 assert.equal(writes.length,start+1)
}
// When a different edit conflicts, there is no project navigation until
// reload. Unsent decisions must still be available to copy before then.
{
 data={revision:'loaded',projects:Array.from({length:3},()=>structuredClone(waiting))}
 await open()
 const start=writes.length
 function draft(i,value){
   d.nodes.nav.children[i+1].onclick()
   const field=decisionForm().children[0]
   field.value=value
   field.oninput()
 }
 draft(0,'<b>Copy exactly</b>')
 draft(1,'Not submitted')
 draft(2,'Submitted once')
 data.revision='newer'
 const remote=structuredClone(data)
 await answer('Answer and pause','Submitted once')
 const checkDrafts=()=>{
   const labels=a.all().map(x=>x.textContent)
   for(const value of ['<b>Copy exactly</b>','Not submitted','Submitted once']){
     assert.equal(labels.filter(s=>s.includes(value)).length,1,value)
   }
   assert.ok(labels.includes('Project 1 · '+waiting.name))
   assert.ok(labels.includes('Project 2 · '+waiting.name))
   assert.ok(!labels.includes('Project 3 · '+waiting.name))
   assert.equal(writes.length,start+1)
   assert.doesNotMatch(JSON.stringify(writes.at(-1)),/Copy exactly|Not submitted/)
   assert.deepEqual(data,remote)
 }
 checkDrafts()
 await a.all().find(x=>x.textContent==='Check save status').onclick()
 checkDrafts()
 discardAndClose()
 await open()
 assert.equal(decisionForm().children[0].value,'')
 assert.ok(!a.all().some(x=>/Copy exactly|Not submitted|Submitted once/.test(x.textContent)))
}
data.projects=[bridge,waiting]
await open()
const unanswered=structuredClone(data)
const writeCount=writes.length
await answer('Answer and pause','   ')
assert.equal(writes.length,writeCount)
assert.deepEqual(data,unanswered)
await answer('Answer and pause','  Wait for review  ')
assert.deepEqual(writes.slice(writeCount),[{revision:unanswered.revision,patch:data}])
assert.notEqual(data.revision,unanswered.revision)
assert.deepEqual(data.projects[0],bridge)
const held=data.projects[1]
assert.equal(held.question,'')
assert.equal(held.paused,true)
assert.equal(held.history.length,1)
assert.match(held.history[0],/Paused.*Retry now\? — Wait for review$/)
assert.deepEqual(run(data.projects,assert.fail).changes,[])
await open()
d.nodes.nav.children[2].onclick()
a.all().find(x=>x.textContent==='Resume').onclick()
await tick()
assert.equal(run(data.projects,()=> 'passed').changes.length,1)
for(const paused of [false,true]){
 data.projects=[{...waiting,paused}]
 await open()
 await answer(paused?'Answer':'Answer and continue','Reviewed')
 assert.equal(data.projects[0].paused,paused)
 assert.equal(data.projects[0].question,'')
 assert.equal(run(data.projects,()=> 'passed').changes.length,paused?0:1)
}
data.projects=[waiting]
await open()
data={revision:'newer',projects:[{...waiting,question:'Updated question'}]}
const newer=structuredClone(data)
await answer('Answer and pause','Check again')
assert.deepEqual(data,newer)
assert.equal(d.nodes['header span'].textContent,'Save unconfirmed')
assert.ok(a.all().some(x=>x.textContent.includes('Check again')))

// An unused proof key must never certify a newly appended check.
const syntax='Check dashboard syntax'
const empty={...dashboard,steps:[],proof:{}}
// Reopen must retire the active proof without losing the original record.
{
 const original='  <b>prior result</b>\nPrevious evidence\n'+'x'.repeat(600)
 const project={...empty,steps:['Manual',syntax],proof:{0:'Keep',1:original},history:['Older note']}
 data={revision:'before-reopen',projects:[project,bridge]}
 await open()
 const start=writes.length
 a.all().filter(x=>x.textContent==='Reopen')[1].onclick()
 await tick()
 assert.deepEqual(writes.slice(start),[{revision:'before-reopen',patch:data}])
 assert.deepEqual(data.projects[1],bridge)
 const reopened=data.projects[0]
 assert.deepEqual(reopened.proof,{0:'Keep'})
 assert.deepEqual(reopened.history.slice(1),['Older note'])
 assert.ok(reopened.history[0].endsWith('Reopened · Milestone 2 · '+syntax+'\nPrevious evidence\n'+original))
 await open()
 assert.ok(a.all().some(x=>x.textContent==='Eligible for automatic check'))
 const archive=a.all().find(x=>x.className==='archive')
 assert.ok(archive&&!archive.open)
 assert.match(archive.children[0].textContent,/Reopened · Milestone 2/)
 assert.equal(archive.children[1].textContent,original)
 const result=run(data.projects,()=> 'passed')
 assert.equal(result.changes.length,1)
 assert.notEqual(result.projects[0].proof[1],original)
 assert.deepEqual(result.projects[0].history.slice(1),reopened.history)
 assert.deepEqual(run(result.projects,assert.fail).changes,[])
 // A stale reopen cannot remove newer evidence or retry the write.
 data={revision:'newer-proof',projects:[{...project,proof:{0:'Updated'}}]}
 const newer=structuredClone(data)
 a.all().find(x=>x.textContent==='Reopen').onclick()
 await tick()
 assert.equal(d.nodes['header span'].textContent,'Save unconfirmed')
 assert.deepEqual(data,newer)
 assert.equal(writes.length,start+2)
 discardAndClose()
}
// Reopening an automatic check must not require a second save to hold it.
{
 const prior='previous check\nwith details'
 const project={...empty,steps:['Manual',syntax],proof:{0:'Keep',1:prior},history:['Earlier']}
 const option=()=>a.all().find(el=>el.textContent==='Reopen and pause')
 for(const stale of [false,true]){
   data={revision:'verified',projects:[project,bridge]}
   await open()
   const start=writes.length
   assert.ok(option(),'offer a single save to reopen and pause')
   assert.equal(a.all().filter(el=>el.textContent==='Reopen and pause').length,1)
   const note=a.all().find(el=>el.placeholder==='Work note')
   note.value='Local only'
   note.oninput()
   if(stale)data.revision='changed'
   const remote=structuredClone(data)
   option().onclick()
   await tick()
   assert.equal(writes.length,start+1)
   const {revision,patch}=writes.at(-1)
   assert.equal(revision,'verified')
   assert.notEqual(patch.revision,revision)
   assert.deepEqual(patch.projects[1],bridge)
   const held=patch.projects[0]
   assert.deepEqual(held,{...project,proof:{0:'Keep'},paused:true,history:[held.history[0],'Earlier']})
   assert.ok(held.history[0].endsWith('Reopened and paused · Milestone 2 · '+syntax+'\nPrevious evidence\n'+prior))
   assert.deepEqual(run(patch.projects,assert.fail).changes,[])
   if(stale){
     assert.deepEqual(data,remote)
     assert.equal(d.nodes['header span'].textContent,'Save unconfirmed')
     assert.ok(a.all().some(el=>el.textContent==='Local only'))
   }else{
     assert.deepEqual(data,patch)
     assert.equal(option(),undefined)
     assert.equal(a.all().find(el=>el.className==='archive').children[1].textContent,prior)
     assert.equal(a.all().find(el=>el.placeholder==='Work note').value,'Local only')
     a.all().find(el=>el.textContent==='Resume').onclick()
     await tick()
     assert.deepEqual(run(data.projects,()=> 'passed').changes.map(c=>c.step),[syntax])
   }
   discardAndClose()
 }
 for(const patch of [{paused:true},{question:'Review?'},{steps:[syntax,syntax]},
   {steps:['Check decisions, revisions and receipts',syntax],proof:{0:false,1:prior}}]){
   data={revision:'held',projects:[{...project,...patch}]}
   await open()
   assert.equal(option(),undefined)
 }
}
// Legacy boards can have repeated names. A manual verification must identify
// its storage position even after queue sorting, filtering and a stale save.
{
 const project={...empty,priority:false,steps:['Review','Review'],proof:{},history:[]}
 const event='Manually verified · Milestone 2 · Review · Checked locally'
 for(const stale of [false,true]){
   data={revision:'old',projects:[project,null,{...structuredClone(project),priority:true}]}
   await open()
   const forms=a.all().filter(x=>x.children[0]?.placeholder==='Evidence for Review')
   const labels=a.all().map(x=>x.textContent)
   const count=writes.length
   if(stale)data.revision='newer'
   const before=structuredClone(data)
   const verify=forms[1]
   verify.children[0].value='Checked locally'
   verify.onsubmit({preventDefault(){}})
   await tick()
   const sent=writes.at(-1).patch.projects
   assert.ok(sent[2].history[0].endsWith(' · '+event))
   assert.deepEqual(sent[2],{...before.projects[2],proof:{1:'Checked locally'},history:[sent[2].history[0]]})
   assert.deepEqual(sent.slice(0,2),before.projects.slice(0,2))
   assert.ok(labels.includes('Project 3 · '+project.name))
   assert.ok(labels.includes('Milestone 2 · Review'))
   if(stale){
     assert.deepEqual(data,before)
     assert.ok(a.all().some(x=>x.textContent==='Project 3 · '+project.name+' · '+event))
     discardAndClose()
   }else{
     assert.deepEqual(data.projects,sent)
     assert.ok(a.all().some(x=>x.textContent==='✓ Milestone 2 · Review'))
   }
   verify.onsubmit({preventDefault(){}})
   await tick()
   assert.equal(writes.length,count+1)
 }
}
// A long audit trail must not bury the first unfinished milestone. Jump by
// position, even if a saved board has repeated labels, without starting work.
{
 const log='First result\n<b>second result</b>\n'+'x'.repeat(500)
 const project={...empty,steps:['Review','Review','Review'],proof:{0:log,2:'Checked'}}
 const start=writes.length
 const shortcut=()=>a.all().find(el=>el.className==='jump')
 for(const [patch,target] of [
   [{},'Milestone 2 · Review'],[{proof:{0:log,1:false}},'Invalid evidence · Milestone 2 · Review'],
   [{paused:true}],[{question:'Wait?'}],[{proof:{0:log,1:'ok',2:'ok'}}],[{steps:[]}]
 ]){
   data.projects=[{...project,...patch}]
   const before=structuredClone(data)
   await open()
   if(target){
     const panel=a.all().find(el=>el.className==='proof')
     assert.ok(panel)
     assert.ok(!panel.open)
     assert.equal(panel.children[1].textContent,log)
     assert.equal(a.all().filter(el=>el.className==='proof').length,1)
     assert.match(shortcut().textContent,/milestone 2 · Review/)
     const row=a.all().find(el=>el.textContent===target)
     let focused=false,scrolled=false
     row.focus=()=>{focused=true}
     row.scrollIntoView=()=>{scrolled=true}
     shortcut().onclick()
     assert.ok(focused&&scrolled)
   }else assert.equal(shortcut(),undefined)
   assert.equal(writes.length,start)
   assert.deepEqual(data,before)
 }
}
async function submitName(label,value){
 const f=[...a.all(),...d.nodes.nav.all()].find(x=>x.children[0]?.placeholder===label)
 assert.ok(f,label)
 f.children[0].value=value
 f.onsubmit({preventDefault(){}})
 await tick()
 return f
}
for(const evidence of ['from an old step',null,false,{},' ']){
 data.projects=[{...empty,proof:{0:evidence}},bridge]
 const original=structuredClone(data)
 const count=writes.length
 await open()
 const f=await submitName('New milestone',syntax)
 assert.equal(writes.length,count,'unmatched evidence must prevent the save')
 assert.deepEqual(data,original)
 assert.equal(f.children[0].value,syntax)
 assert.ok(a.all().some(x=>x.textContent.includes('unmatched evidence')))
 assert.deepEqual(run(data.projects,assert.fail).changes,[])
}
// Review the occupied slot before freeing it. Archiving must never create a
// milestone, release a hold, or reuse that proof when the name is submitted.
{
 const archive=()=>a.all().find(x=>x.textContent==='Move unmatched evidence to Activity')
 const field=()=>a.all().find(x=>x.placeholder==='New milestone')
 for(const evidence of ['<b>old</b>\nPrevious evidence\nnext',null,false,0,['old'],{value:1},' ']){
   const project={...empty,steps:['Existing'],proof:{0:'Keep',1:evidence,4:'Later'},paused:true,question:'Wait?',history:['Prior']}
   data={revision:'occupied',projects:[project,bridge]}
   await open()
   const start=writes.length
   field().value=syntax
   field().oninput()
   await submitName('New milestone',syntax)
   assert.equal(writes.length,start)
   assert.ok(archive(),'missing recovery for unmatched evidence')
   assert.ok(a.all().some(x=>x.textContent===JSON.stringify(evidence)))
   archive().onclick()
   await tick()
   assert.deepEqual(writes.slice(start),[{revision:'occupied',patch:data}])
   assert.deepEqual(data.projects[1],bridge)
   const saved=data.projects[0]
   assert.deepEqual(saved,{...project,proof:{0:'Keep',4:'Later'},history:[saved.history[0],'Prior']})
   assert.ok(saved.history[0].endsWith('Archived unmatched evidence · Position 2\nPrevious evidence\n'+JSON.stringify(evidence)))
   const archived=a.all().find(x=>x.className==='archive')
   assert.deepEqual(JSON.parse(archived.children[1].textContent),evidence)
   assert.equal(archive(),undefined)
   assert.equal(field().value,syntax)
   assert.doesNotMatch(JSON.stringify(writes.at(-1)),/Check dashboard syntax/)
   await submitName('New milestone',syntax)
   assert.deepEqual(data.projects[0].steps,['Existing',syntax])
   assert.deepEqual(data.projects[0].proof,saved.proof)
   assert.deepEqual(run(data.projects,assert.fail).changes,[])
 }
 data={revision:'occupied',projects:[{...empty,proof:{0:'old'}}]}
 await open()
 const start=writes.length
 data={revision:'newer',projects:[{...empty,steps:[syntax],proof:{0:'new proof'}}]}
 const latest=structuredClone(data)
 archive().onclick()
 await tick()
 assert.equal(d.nodes['header span'].textContent,'Save unconfirmed')
 assert.deepEqual(data,latest)
 assert.equal(writes.length,start+1)
 discardAndClose()
}
// Clearing a bad result can unblock later jobs too. Offer an atomic hold
// before the runner has opened a question, and retain the ordinary repair.
{
 const first='Check decisions, revisions and receipts'
 const bad={old:'<b>invalid</b>\nPrevious evidence\nnext'}
 const project={...empty,steps:[syntax,first,'Manual'],proof:{1:bad,2:'Keep'},history:['Prior']}
 const option=()=>a.all().find(el=>el.textContent==='Clear and pause')
 const eligible=ps=>run(ps,()=> 'passed').changes.map(c=>c.step)
 for(const mode of ['hold','stale','clear']){
   data={revision:'invalid',projects:[project,bridge]}
   await open()
   const start=writes.length
   assert.ok(option(),'allow a hold when repairing the first automatic job')
   const note=a.all().find(el=>el.placeholder==='Work note')
   note.value='Local note'
   note.oninput()
   if(mode==='stale')data.revision='changed'
   const remote=structuredClone(data)
   const hold=mode!=='clear'
   const button=hold?option():a.all().find(el=>el.textContent==='Clear invalid evidence')
   button.onclick()
   await tick()
   button.onclick()
   await tick()
   assert.equal(writes.length,start+1)
   const {revision,patch}=writes.at(-1)
   assert.equal(revision,'invalid')
   assert.notEqual(patch.revision,revision)
   const event=patch.projects[0].history[0]
   assert.ok(event.endsWith('Cleared invalid evidence'+(hold?' and paused':'')+' · Milestone 2 · '+first+'\nPrevious evidence\n'+JSON.stringify(bad)))
   assert.deepEqual(patch.projects,[{...project,proof:{2:'Keep'},history:[event,'Prior'],...(hold?{paused:true}:{})},bridge])
   assert.deepEqual(eligible(patch.projects),hold?[]:[first,syntax])
   if(mode==='stale'){
     assert.deepEqual(data,remote)
     assert.equal(d.nodes['header span'].textContent,'Save unconfirmed')
     assert.ok(a.all().some(el=>el.textContent==='Local note'))
   }else{
     assert.deepEqual(data,patch)
     assert.deepEqual(JSON.parse(a.all().find(el=>el.className==='archive').children[1].textContent),bad)
     if(hold){
       a.all().find(el=>el.textContent==='Resume').onclick()
       await tick()
       assert.deepEqual(eligible(data.projects),[first,syntax])
     }
   }
   discardAndClose()
 }
 for(const projects of [[{...project,paused:true}],[{...project,question:'Wait?'}],
   [project,{name:project.name}],[{...project,steps:[syntax,first,first]}],
   [{...project,steps:[syntax,'Manual']}]]){
   data={revision:'held',projects}
   await open()
   assert.equal(option(),undefined)
 }
}
// Clearing an invalid value must retain the original JSON and its exact position,
// even for duplicate labels. Only an explicit decision may release the hold.
{
 const clear=()=>a.all().find(x=>x.textContent==='Clear invalid evidence')
 for(const value of [null,false,0,'  ',['old'],{note:'<b>old</b>\nPrevious evidence\nnext'}]){
   const project={...waiting,steps:[syntax,syntax],proof:{0:'Keep',1:value},paused:true,history:['Prior']}
   data={revision:'invalid',projects:[project,bridge]}
   await open()
   const start=writes.length
   const button=clear()
   button.onclick()
   await tick()
   const saved=data.projects[0]
   assert.ok(saved.history[0].endsWith('Cleared invalid evidence · Milestone 2 · '+syntax+'\nPrevious evidence\n'+JSON.stringify(value)))
   assert.deepEqual(saved,{...project,proof:{0:'Keep'},history:[saved.history[0],'Prior']})
   assert.deepEqual(data.projects[1],bridge)
   const archive=a.all().find(x=>x.className==='archive')
   assert.deepEqual(JSON.parse(archive.children[1].textContent),value)
   button.onclick()
   await tick()
   assert.deepEqual(writes.slice(start),[{revision:'invalid',patch:data}])
   assert.deepEqual(run(data.projects,assert.fail).changes,[])
 }
 data={revision:'invalid',projects:[{...waiting,proof:{0:{original:1}}}]}
 await open()
 assert.ok(a.all().some(x=>x.textContent==='{"original":1}'))
 data={revision:'newer',projects:[{...waiting,proof:{0:'Verified elsewhere'}}]}
 const latest=structuredClone(data)
 clear().onclick()
 await tick()
 assert.equal(d.nodes['header span'].textContent,'Save unconfirmed')
 assert.deepEqual(data,latest)
 assert.ok(a.all().some(x=>x.textContent.endsWith('\nPrevious evidence\n{"original":1}')))
 discardAndClose()
}
// A new automatic milestone can become eligible on the first write.
{
 const form=()=>a.all().find(el=>el.children[0]?.placeholder==='New milestone')
 const type=value=>{
   const field=form().children[0]
   field.value=value
   field.oninput()
 }
 const option=()=>form().children.find(el=>el.textContent==='Add and pause'&&!el.hidden)
 const submit=async()=>{
   const submitter=option()
   assert.ok(submitter,'eligible additions need a pause option')
   form().onsubmit({preventDefault(){},submitter})
   await tick()
 }
 const project={...empty,steps:['Manual'],proof:{0:'Keep'},history:['Prior']}
 data={revision:'append',projects:[project,bridge]}
 await open()
 const start=writes.length
 type('  '+syntax+'  ')
 assert.ok(option())
 assert.ok(form().children.some(el=>!el.hidden&&el.textContent.includes('next cycle')))
 type('Manual follow-up')
 assert.equal(option(),undefined)
 type(syntax)
 d.nodes.nav.children[2].onclick()
 d.nodes.nav.children[1].onclick()
 assert.equal(form().children[0].value,syntax)
 assert.equal(writes.length,start)
 await submit()
 assert.deepEqual(writes.slice(start),[{revision:'append',patch:data}])
 const saved=data.projects[0]
 assert.deepEqual(saved,{...project,paused:true,steps:['Manual',syntax],history:[saved.history[0],'Prior']})
 assert.ok(saved.history[0].endsWith('Added and paused · '+syntax))
 assert.deepEqual(data.projects[1],bridge)
 assert.deepEqual(run(data.projects,assert.fail).changes,[])
 a.all().find(el=>el.textContent==='Resume').onclick()
 await tick()
 const result=run(data.projects,()=> 'passed')
 assert.deepEqual(result.changes.map(x=>x.step),[syntax])
 assert.deepEqual(run(result.projects,assert.fail).changes,[])
 for(const patch of [{paused:true},{question:'Wait?'},{steps:[syntax]},
   {proof:{1:'Unmatched'}},{steps:['Check decisions, revisions and receipts'],proof:{0:null}}]){
   data={revision:'held',projects:[{...project,...patch}]}
   await open()
   type(syntax)
   assert.equal(option(),undefined)
 }
 data={revision:'duplicate',projects:[project,{...project,history:null}]}
 await open()
 type(syntax)
 assert.equal(option(),undefined)
 data={revision:'stale-add',projects:[project]}
 await open()
 type(syntax)
 data={revision:'newer',projects:[{...project,question:'Keep me'}]}
 const latest=structuredClone(data)
 await submit()
 assert.deepEqual(data,latest)
 assert.equal(d.nodes['header span'].textContent,'Save unconfirmed')
 assert.ok(a.all().some(el=>el.textContent.endsWith('Added and paused · '+syntax)))
 discardAndClose()
}
// A project name belongs to the board. Milestone names belong to individual records.
{
 data={revision:'names',projects:[structuredClone(empty),structuredClone(empty)]}
 await open()
 const start=writes.length
 const select=i=>d.nodes.nav.children[i+1].onclick()
 const project='New project',step='New milestone'
 const field=label=>[...a.all(),...d.nodes.nav.all()].find(el=>el.placeholder===label)
 const type=(label,value)=>{
   const el=field(label)
   el.value=value
   el.oninput?.()
 }
 type(project,'Future project')
 type(step,'First draft')
 select(1)
 assert.equal(field(project).value,'Future project')
 assert.equal(field(step).value,'')
 type(step,'Other draft')
 select(0)
 assert.equal(field(step).value,'First draft')
 await submitName(step,'First draft')
 assert.equal(field(step).value,'')
 assert.deepEqual(data.projects[0].steps,['First draft'])
 assert.doesNotMatch(JSON.stringify(writes.at(-1)),/Future project|Other draft/)
 type(step,'First draft')
 await submitName(step,'First draft') // duplicate rejected without consuming input
 select(1)
 assert.equal(field(step).value,'Other draft')
 select(0)
 assert.equal(field(step).value,'First draft')
 type(step,'')
 data.revision='newer'
 const remote=structuredClone(data)
 await submitName('Work note','Save this only')
 const labels=a.all().map(el=>el.textContent)
 for(const value of ['Future project','Other draft'])
   assert.equal(labels.filter(s=>s.includes(value)).length,1,value)
 assert.ok(!labels.some(s=>s.includes('First draft')))
 assert.equal(writes.length,start+2)
 assert.doesNotMatch(JSON.stringify(writes.at(-1)),/Future project|Other draft/)
 assert.deepEqual(data,remote)
 discardAndClose()
 await open()
 select(1)
 assert.equal(field(project).value,'')
 assert.equal(field(step).value,'')
 type(project,'Future project')
 await submitName(project,'Future project')
 assert.equal(field(project).value,'')
 assert.equal(data.projects.at(-1).name,'Future project')
}
// Writing a note or question must not change the queue until its own submit.
{
 data={revision:'feedback-base',projects:[structuredClone(empty),structuredClone(empty)]}
 await open()
 const start=writes.length
 const select=i=>d.nodes.nav.children[i+1].onclick()
 const field=label=>a.all().find(el=>el.placeholder===label)
 const type=(label,value)=>{
   const el=field(label)
   el.value=value
   el.oninput?.()
 }
 const note='Work note',question='Open question'
 type(note,'First note')
 type(question,'<b>Hold?</b>')
 select(1)
 assert.equal(field(note).value??'','')
 assert.equal(field(question).value??'','')
 type(note,'Second note')
 type(question,'Delete this')
 type(question,'')
 select(0)
 assert.equal(field(note).value,'First note')
 assert.equal(field(question).value,'<b>Hold?</b>')
 assert.equal(writes.length,start)
 await submitName(note,'First note')
 assert.equal(field(note).value,'')
 assert.equal(field(question).value,'<b>Hold?</b>')
 assert.match(data.projects[0].history[0],/First note$/)
 assert.ok(!data.projects[0].question)
 assert.doesNotMatch(JSON.stringify(writes.at(-1)),/Hold\?|Second note|Delete this/)
 select(1)
 assert.equal(field(question).value,'')
 assert.equal(field(note).value,'Second note')
 select(0)
 type(note,'Unsent')
 data.revision='another edit'
 const remote=structuredClone(data)
 await submitName(question,'<b>Hold?</b>')
 const labels=a.all().map(el=>el.textContent)
 for(const value of ['Unsent','Second note','<b>Hold?</b>'])
   assert.equal(labels.filter(s=>s.includes(value)).length,1,value)
 assert.ok(!labels.some(s=>s.includes('Delete this')))
 assert.equal(writes.length,start+2)
 assert.doesNotMatch(JSON.stringify(writes.at(-1)),/Unsent|Second note/)
 assert.deepEqual(data,remote)
 discardAndClose()
 await open()
 for(const i of [0,1]){
   select(i)
   assert.equal(field(note).value,'')
   assert.equal(field(question).value,'')
 }
}
// Evidence stays local until Verify, even with identical project and step names.
{
 const make=()=>({...structuredClone(waiting),question:'',steps:['Manual','Manual']})
 data={revision:'evidence-base',projects:[make(),make()]}
 await open()
 const start=writes.length
 const select=i=>d.nodes.nav.children[i+1].onclick()
 const fields=()=>a.all().filter(x=>x.placeholder==='Evidence for Manual')
 function type(i,value){
   const field=fields()[i]
   field.value=value
   field.oninput?.()
 }
 type(0,'<b>first draft</b>')
 type(1,'Second draft')
 select(1)
 assert.deepEqual(fields().map(f=>f.value??''),['',''])
 type(0,'Other project')
 select(0)
 assert.deepEqual(fields().map(f=>f.value),['<b>first draft</b>','Second draft'])
 assert.equal(writes.length,start)
 await submitName('Work note','Reviewed')
 assert.equal(fields()[1].value,'Second draft')
 assert.doesNotMatch(JSON.stringify(writes.at(-1)),/draft|Other project/)
 await submitName('Evidence for Manual','<b>first draft</b>')
 assert.deepEqual(data.projects[0].proof,{0:'<b>first draft</b>'})
 assert.equal(fields()[0].value,'Second draft')
 assert.doesNotMatch(JSON.stringify(writes.at(-1)),/Second draft|Other project/)
 a.all().find(x=>x.textContent==='Reopen').onclick()
 await tick()
 assert.deepEqual(fields().map(f=>f.value??''),['','Second draft'])
 type(1,'')
 select(1)
 assert.equal(fields()[0].value,'Other project')
 select(0)
 assert.equal(fields()[1].value??'','')
 type(0,'Submitted evidence')
 type(1,'<b>copy this</b>')
 data.revision='concurrent'
 const remote=structuredClone(data)
 await submitName('Evidence for Manual','Submitted evidence')
 const labels=a.all().map(x=>x.textContent)
 for(const value of ['Submitted evidence','<b>copy this</b>','Other project'])
   assert.equal(labels.filter(s=>s.includes(value)).length,1)
 assert.ok(labels.includes('Project 1 · '+waiting.name+' · Milestone 2 · Manual'))
 assert.equal(writes.length,start+4)
 assert.doesNotMatch(JSON.stringify(writes.at(-1)),/copy this|Other project/)
 assert.deepEqual(data,remote)
 discardAndClose()
 await open()
 for(const i of [0,1]){
   select(i)
   assert.deepEqual(fields().map(f=>f.value??''),['',''])
 }
}
// A receipt can replace the manual restart field with proof or a file input.
for(const resumed of [false,true]){
 data={revision:'receipt-base',projects:[{...structuredClone(bridge),proof:{}}]}
 await open()
 const field=a.all().find(x=>x.placeholder==='Evidence for Test restart recovery')
 field.value='Local restart draft'
 field.oninput()
 await choose({...receipt,resumed})
 assert.ok(a.all().some(x=>x.textContent==='Local restart draft'))
 assert.doesNotMatch(JSON.stringify(writes.at(-1)),/Local restart draft/)
 assert.equal(!!data.projects[0].proof[2],resumed)
 const count=writes.length
 discardAndClose()
 assert.equal(writes.length,count)
}
// Exact duplicate names disable runner matching and receipt assignment.
data.projects=[{...empty,steps:[syntax],proof:{5:'preserve'}},bridge,{...bridge,name:'Hidden',history:null}]
await open()
const beforeAdd=structuredClone(data)
const countBeforeAdd=writes.length
for(const name of [bridge.name,empty.name,'Hidden']){
 await submitName('New project','  '+name+'  ')
 assert.ok(d.nodes.nav.all().some(x=>x.textContent.includes('project name is already in use')))
}
await submitName('New milestone',' '+syntax+' ')
assert.ok(a.all().some(x=>x.textContent.includes('milestone name is already in use')))
assert.equal(writes.length,countBeforeAdd)
assert.deepEqual(data,beforeAdd)
const scheduling='Check project scheduling and recovery'
await submitName('New milestone',scheduling)
assert.equal(writes.length,countBeforeAdd+1)
assert.equal(writes.at(-1).revision,beforeAdd.revision)
assert.deepEqual(data.projects[0].steps,[syntax,scheduling])
assert.deepEqual(data.projects[0].proof,{5:'preserve'})
assert.deepEqual(data.projects.slice(1),beforeAdd.projects.slice(1))
const scheduled=run(data.projects,()=> 'passed')
assert.deepEqual(scheduled.changes.map(c=>c.step),[scheduling,syntax])
assert.deepEqual(run(scheduled.projects,assert.fail).changes,[])
await submitName('New project','Fresh')
assert.equal(data.projects.at(-1).name,'Fresh')
assert.equal(selected(),'Fresh')

// Closing the dialog while a write is pending must not hide a failed edit.
// A fresh read would otherwise replace the only copy of the user's decision.
const launcher=d.nodes['#open'], dialog=d.nodes.dialog
const close=()=>d.nodes['header button'].onclick()
const normalLabel=launcher.textContent
const from=global.supabase.from
let release
global.supabase.from=()=>{
 const query=from()
 const finish=query.single.bind(query)
 query.single=()=>new Promise(resolve=>{release=()=>resolve(finish())})
 return query
}
for(const reopenEarly of [false,true]){
 data={revision:'base',projects:[waiting]}
 close()
 await open()
 const start=writes.length
 await answer('Answer and pause','Keep my draft')
 assert.equal(d.nodes['header span'].textContent,'Saving…')
 close()
 data={revision:'changed',projects:[{...waiting,question:'New question'}]}
 const remote=structuredClone(data)
 if(reopenEarly){
   await open()
   assert.equal(dialog.open,true,'show the pending save without starting a read')
   assert.equal(d.nodes['header span'].textContent,'Saving…')
 }
 release()
 await tick()
 if(!reopenEarly){
   assert.match(launcher.textContent,/Save unconfirmed/)
   await open()
 }
 assert.equal(dialog.open,true)
 assert.equal(d.nodes['header span'].textContent,'Save unconfirmed')
 assert.ok(a.all().some(x=>x.textContent.includes('Keep my draft')))
 assert.equal(launcher.textContent,normalLabel)
 // An unconfirmed submission also needs protection, even without other drafts.
 close()
 assert.equal(d.nodes['#discard'].open,true)
 assert.ok(d.nodes['#draftReview'].all().some(x=>x.textContent.includes('Keep my draft')))
 d.nodes['#keep'].onclick()
 assert.ok(a.all().some(x=>x.textContent.includes('Keep my draft')))
 discardAndClose()
 await open()
 assert.ok(a.all().some(x=>x.textContent.includes('New question')))
 assert.ok(!a.all().some(x=>x.textContent.includes('Keep my draft')))
 assert.deepEqual(data,remote)
 assert.equal(writes.length,start+1)
}
// A successful background save should reopen normally with fresh cloud data.
await answer('Answer and continue','Proceed')
close()
release()
await tick()
assert.equal(launcher.textContent,normalLabel)
assert.match(data.projects[0].history[0],/Proceed/)
data.projects=[bridge]
await open()
assert.equal(selected(),bridge.name)
global.supabase.from=from
// A write can commit even when its response is lost. Check the exact revision
// without replaying the edit, and use it for the next guarded save.
{
 const verify=()=>a.all().find(x=>x.textContent==='Check save status')
 const draft=()=>a.all().some(x=>x.textContent.includes('Review before retry'))
 let checks=0,finishCheck
 global.supabase.from=()=>{
   const query=from()
   const commit=query.single.bind(query)
   const read=query.maybeSingle.bind(query)
   query.single=async()=>{commit();throw Error('lost response')}
   query.select=fields=>{query.fields=fields;return query}
   query.maybeSingle=()=>{
     if(query.fields!=='revision')return read()
     checks++
     assert.equal(query.owner,'owner')
     assert.equal(query.rev,writes.at(-1).patch.revision)
     return new Promise(resolve=>{finishCheck=resolve})
   }
   return query
 }
 data={revision:'before',projects:[bridge,waiting]}
 await open()
 const start=writes.length
 await answer('Answer and pause','Review before retry')
 const committed=structuredClone(data)
 assert.equal(checks,0)
 assert.ok(verify(),'missing read-only confirmation option')
 assert.ok(draft())
 for(const result of [{data:null},{data:{revision:'different'}},{data:{revision:data.revision},error:true}]){
   const button=verify()
   const before=checks
   const pending=button.onclick()
   await button.onclick()
   assert.equal(checks,before+1)
   discardAndClose()
   finishCheck(result)
   await pending
   assert.match(launcher.textContent,/Save unconfirmed/)
   await open()
   assert.ok(draft())
   assert.ok(verify())
   assert.equal(writes.length,start+1)
   assert.deepEqual(data,committed)
 }
 const checking=verify().onclick()
 discardAndClose()
 await open()
 assert.ok(draft())
 close()
 const review=()=>d.nodes['#draftReview'].all().map(x=>x.textContent)
 assert.ok(review().includes('Save unconfirmed'))
 finishCheck({data:{revision:committed.revision}})
 await checking
 assert.ok(review().includes('Save confirmed.'))
 assert.ok(!review().some(text=>text.includes('Review before retry')))
 d.nodes['#discard'].oncancel({preventDefault(){}})
 assert.equal(d.nodes['#discard'].open,false)
 assert.deepEqual(review(),[''])
 assert.equal(verify(),undefined)
 assert.ok(a.all().some(x=>x.textContent==='Resume'))
 assert.equal(selected(),waiting.name)
 assert.deepEqual(data,committed)
 assert.equal(writes.length,start+1)
 global.supabase.from=from
 a.all().find(x=>x.textContent==='Resume').onclick()
 await tick()
 assert.equal(writes.at(-1).revision,committed.revision)
 assert.equal(data.projects[1].history.length,2)
 assert.deepEqual(data.projects[0],bridge)
}
// Show the same eligibility the runner uses, without changing the board.
const ready={...empty,steps:[syntax,'Check signed-in dashboard']}
for(const [patch,extra,expected] of [
 [{},[],'Eligible for automatic check'],
 [{paused:true},[],'Automatic check on hold · Paused'],
 [{question:'Review?'},[],'Automatic check on hold · Decision needed'],
 [{steps:[syntax,syntax]},[],'Automatic check on hold · Duplicate milestone'],
 [{},[{...ready,history:null}],'Automatic check on hold · Duplicate project'],
 [{proof:{0:'verified'}}], // Verified checks no longer need scheduling hints.
]){
 data.projects=[{...ready,...patch},...(extra??[])]
 const original=structuredClone(data)
 const count=writes.length
 await open()
 const labels=a.all().map(el=>el.textContent)
 if(expected)assert.ok(labels.includes(expected),expected)
 else assert.ok(!labels.some(label=>/^(Eligible|Automatic check)/.test(label)))
 if(!patch.steps)assert.ok(labels.includes('No automatic check'))
 const eligible=labels.filter(label=>label==='Eligible for automatic check').length
 assert.equal(run(data.projects,()=> 'passed').changes.length,eligible)
 assert.equal(writes.length,count)
 assert.deepEqual(data,original)
}
const decisions='Check decisions, revisions and receipts'
// Follow the last unsuccessful job by its allowlisted name. A question is
// free text, and a manual verification can suppress the expected retry.
{
 const review=()=>a.all().find(el=>el.className==='jump')
 const warned=()=>a.all().some(el=>el.textContent.includes('Saved evidence prevents an automatic retry'))
 for(const status of ['failed','timeout','incomplete']){
   const project={...empty,steps:['Manual',syntax,scheduling],history:[]}
   const [held]=run([project],()=>status).projects
   data.projects=[held]
   const start=writes.length
   await open()
   assert.ok(review(),'a held check needs a link to its milestone')
   assert.equal(held.run.step,scheduling)
   assert.match(review().textContent,/milestone 3 · Check project scheduling/)
   const row=a.all().find(el=>el.textContent===scheduling)
   let focused=false
   row.focus=()=>{focused=true}
   row.scrollIntoView=()=>{}
   review().onclick()
   assert.ok(focused)
   assert.equal(warned(),false)
   assert.equal(writes.length,start)
   assert.deepEqual(run(data.projects,assert.fail).changes,[])
   const manual=a.all().find(el=>el.children[0]?.placeholder==='Evidence for '+scheduling)
   manual.children[0].value='Reviewed manually'
   manual.onsubmit({preventDefault(){}})
   await tick()
   assert.ok(warned())
   assert.equal(data.projects[0].question,held.question)
   assert.deepEqual(run(data.projects,assert.fail).changes,[])
   assert.deepEqual(run([{...data.projects[0],question:''}],()=> 'passed').changes.map(c=>c.step),[syntax])
   a.all().find(el=>el.textContent==='Reopen').onclick()
   await tick()
   assert.equal(warned(),false)
   assert.deepEqual(run(data.projects,assert.fail).changes,[])
   await answer('Answer and continue','Retry')
   const done=run(data.projects,()=> 'passed')
   assert.deepEqual(done.changes.map(c=>c.step),[scheduling,syntax])
   assert.deepEqual(run(done.projects,assert.fail).changes,[])
   data.projects=done.projects
   await open()
   assert.equal(warned(),false)
   assert.match(review().textContent,/milestone 1 · Manual/)
   for(const [patch,extra] of [
     [{run:{at:held.run.at,status}}],[{run:{...held.run,step:'Manual'}}],
     [{run:{...held.run,status:'passed'}}],[{steps:[scheduling,scheduling]}],
     [{},[{...held,history:null}]]
   ]){
     data.projects=[{...held,...patch},...(extra??[])]
     await open()
     assert.equal(review(),undefined)
     assert.equal(warned(),false)
   }
 }
}
// Before lifting a hold, show the same checks the runner could attempt.
// A disabled action or a second hold must never promise a release.
{
 const preview=()=>a.all().find(el=>el.className==='release')
 const steps=[syntax,'Manual',scheduling,decisions]
 for(const paused of [true,false]){
   const hold=paused?{paused:true}:{question:'Ready?'}
   for(const [patch,extra] of [
     [{},[]],[{proof:{2:'done'}},[]],[{proof:{0:'done',2:'done',3:'done'}},[]],
     [{steps:[...steps,decisions]},[]],[{},[{...empty,history:null}]]
   ]){
     data.projects=[{...empty,steps,...patch,...hold},...extra]
     const before=structuredClone(data)
     const count=writes.length
     await open()
     const panel=preview()
     assert.ok(panel,'show eligibility before releasing the last hold')
     assert.match(panel.textContent,paused?/If you resume/:/If you answer and continue/)
     const expected=panel.children.map(el=>el.textContent)
     if(!expected.length)assert.match(panel.textContent,/no automatic checks/i)
     assert.equal(writes.length,count)
     assert.deepEqual(data,before)
     if(paused){
       a.all().find(el=>el.textContent==='Resume').onclick()
       await tick()
     }else await answer('Answer and continue','Reviewed')
     const result=run(data.projects,()=> 'passed')
     assert.deepEqual(expected,result.changes.map(({step})=>'Milestone '+(steps.indexOf(step)+1)+' · '+step))
     assert.equal(writes.length,count+1)
     assert.equal(preview(),undefined)
   }
   data.projects=[{...empty,steps,proof:{2:false},...hold}]
   await open()
   assert.equal(preview(),undefined)
 }
 data.projects=[{...waiting,paused:true}]
 await open()
 assert.equal(preview(),undefined)
 assert.ok(a.all().some(el=>el.textContent.includes('Resuming leaves the question open')))
 await answer('Answer','Still paused')
 assert.match(preview().textContent,/If you resume/)
 assert.deepEqual(run(data.projects,assert.fail).changes,[])
}
// A bad receipt blocks subsequent jobs in runner order, even after a UI reorder.
for(const [steps,invalid,eligible,held] of [
 [[syntax,scheduling,decisions],2,[],2],
 [[syntax,scheduling,decisions],1,[decisions],1],
 [[syntax,scheduling,decisions],0,[decisions,scheduling],0],
 [[decisions,decisions,syntax],0,[syntax],0],
 [['Manual',syntax],0,[syntax],0]
]){
 data.projects=[{...empty,steps,proof:{[invalid]:false}}]
 const original=structuredClone(data)
 const count=writes.length
 await open()
 const labels=a.all().map(el=>el.textContent)
 const calls=[]
 run(data.projects,file=>{calls.push(file);return 'passed'})
 assert.deepEqual(calls,eligible.map(step=>projectJobs.find(job=>job[1]===step)[2]))
 assert.equal(labels.filter(label=>label==='Eligible for automatic check').length,calls.length)
 assert.equal(labels.filter(label=>label==='Automatic check on hold · Invalid evidence for '+steps[invalid]).length,held)
 assert.equal(writes.length,count)
 assert.deepEqual(data,original)
}
// When the board is active, point to the first runner blocker even if it is
// below unfinished manual work or other broken evidence in display order.
{
 const plan=()=>a.all().find(el=>el.className==='schedule')
 const jump=()=>a.all().find(el=>el.className==='jump')
 const project={...empty,steps:['Manual',syntax,scheduling,decisions],proof:{1:false,2:null}}
 data.projects=[project]
 const original=structuredClone(data)
 const start=writes.length
 await open()
 assert.match(jump().textContent,/milestone 3/)
 assert.match(plan().textContent,/execution order/)
 assert.deepEqual(plan().children.map(el=>el.textContent),[
   'Milestone 4 · '+decisions,'Invalid evidence will stop automatic checks at milestone 3.'
 ])
 const row=a.all().find(el=>el.textContent==='Invalid evidence · '+scheduling)
 let focused=false,scrolled=false
 row.focus=()=>{focused=true}
 row.scrollIntoView=()=>{scrolled=true}
 jump().onclick()
 assert.ok(focused&&scrolled)
 assert.deepEqual(data,original)
 assert.equal(writes.length,start)
 for(const [label,target] of [[scheduling,2],[syntax,1]]){
   const broken=a.all().find(el=>el.textContent==='Invalid evidence · '+label)
   broken.all().find(el=>el.textContent==='Clear invalid evidence').onclick()
   await tick()
   assert.match(jump().textContent,new RegExp('milestone '+target+' ·'))
   const result=run(data.projects,()=> 'passed')
   const expected=result.changes.filter(c=>c.status==='passed')
     .map(c=>'Milestone '+(project.steps.indexOf(c.step)+1)+' · '+c.step)
   assert.deepEqual(plan().children.filter(el=>el.textContent.startsWith('Milestone ')).map(el=>el.textContent),expected)
   assert.equal(plan().children.some(el=>el.textContent.includes('will stop')),target===2)
 }
 assert.equal(writes.length,start+2)
 for(const [patch,extra] of [
   [{paused:true},[]],[{question:'Wait?'},[]],[{},[{...project,history:null}]],
   [{proof:{1:'ok',2:'ok',3:'ok'}},[]],[{steps:[syntax,syntax]},[]]
 ]){
   data.projects=[{...project,...patch},...extra]
   await open()
   assert.equal(plan(),undefined)
 }
 assert.equal(writes.length,start+2)
}
// A decision must not release the same invalid job into another blocked cycle.
{
 const broken={...empty,steps:[syntax,'Manual',decisions],proof:{0:null,1:false,2:'  '}}
 data.projects=run([broken],assert.fail).projects
 const blocked=structuredClone(data)
 const before=writes.length
 await open()
 const field=()=>decisionForm().children[0]
 const review=()=>a.all().find(el=>el.className==='jump')
 const clear=async label=>{
   const row=a.all().find(el=>el.textContent==='Invalid evidence · '+label)
   row.children[0].onclick()
   await tick()
 }
 assert.equal(decisionForm().children[1].disabled,true)
 assert.match(review().textContent,/milestone 3/)
 field().value='Reviewed'
 field().oninput()
 decisionForm().onsubmit({preventDefault(){}})
 await answer('Answer and continue','Reviewed')
 assert.equal(writes.length,before)
 assert.deepEqual(data,blocked)
 await clear(decisions)
 assert.equal(field().value,'Reviewed')
 assert.match(review().textContent,/milestone 1/)
 assert.equal(decisionForm().children[1].disabled,true)
 await clear(syntax)
 assert.equal(field().value,'Reviewed')
 assert.equal(review(),undefined)
 assert.ok(!decisionForm().children[1].disabled)
 assert.equal(data.projects[0].question,blocked.projects[0].question)
 await answer('Answer and continue','Reviewed')
 assert.equal(run(data.projects,()=> 'passed').changes.length,2)
 assert.deepEqual(data.projects[0].proof,{1:false})
 data=structuredClone(blocked)
 await open()
 await answer('Answer and pause','Keep on hold')
 assert.equal(data.projects[0].paused,true)
 assert.deepEqual(data.projects[0].proof,broken.proof)
 assert.equal(run(data.projects,assert.fail).changes.length,0)
 // Answer and pause must not bypass the same protection via Resume.
 const resume=()=>a.all().find(el=>el.textContent==='Resume')
 const held=structuredClone(data)
 const count=writes.length
 assert.equal(resume().disabled,true)
 assert.ok(a.all().some(el=>el.textContent.includes('milestone 3 before resuming')))
 assert.match(review().textContent,/milestone 3/)
 resume().onclick?.()
 await tick()
 assert.equal(writes.length,count)
 assert.deepEqual(data,held)
 await clear(decisions)
 assert.equal(resume().disabled,true)
 assert.match(review().textContent,/milestone 1/)
 await clear(syntax)
 assert.equal(review(),undefined)
 assert.ok(!resume().disabled)
 assert.equal(data.projects[0].paused,true)
 assert.deepEqual(run(data.projects,assert.fail).changes,[])
 const revision=data.revision
 resume().onclick()
 await tick()
 assert.equal(writes.length,count+3)
 assert.equal(writes.at(-1).revision,revision)
 assert.equal(data.projects[0].paused,false)
 assert.deepEqual(data.projects[0].proof,{1:false})
 assert.deepEqual(run(data.projects,()=> 'passed').changes.map(c=>c.step),[decisions,syntax])
 // With both holds active, only the last release needs to wait for repair.
 for(const answerFirst of [true,false]){
   data.projects=[{...waiting,paused:true,proof:{0:false}}]
   await open()
   assert.ok(!resume().disabled)
   assert.ok(!decisionForm().children[1].disabled)
   if(answerFirst){
     await answer('Answer','Reviewed')
     assert.equal(resume().disabled,true)
   }else{
     resume().onclick()
     await tick()
     assert.equal(data.projects[0].question,waiting.question)
     assert.equal(decisionForm().children[1].disabled,true)
   }
   assert.match(review().textContent,/milestone 1/)
   assert.deepEqual(run(data.projects,assert.fail).changes,[])
 }
 // Manual evidence and ambiguous jobs cannot trigger a runner question.
 for(const projects of [
   [{...empty,paused:true,steps:['Manual'],proof:{0:null}}],
   [{...empty,paused:true,steps:[syntax,syntax],proof:{0:null}}],
   [{...ready,paused:true,proof:{0:null}},{...ready,history:null}]
 ]){
   data.projects=projects
   await open()
   assert.ok(!resume().disabled)
   assert.equal(review(),undefined)
 }
 for(const projects of [
   [{...waiting,steps:[syntax,syntax],proof:{0:false}}],
   [{...waiting,proof:{0:false}},{...waiting,history:null}],
   [{...waiting,paused:true,proof:{0:false}}]
 ]){
   data.projects=projects
   await open()
   assert.ok(!decisionForm().children[1].disabled)
   assert.equal(review(),undefined)
 }
}
{
 // A runner can advance the board while there are drafts in several projects.
 const original=global.supabase.from
 const reads=[]
 let reply
 const count=writes.length
 data={revision:'local',projects:[bridge,other]}
 const button=()=>a.all().find(x=>x.textContent==='Check for updates')
 const feedback=()=>a.all().some(x=>x.textContent.includes('Board changed'))
 const note=()=>a.all().find(x=>x.placeholder==='Work note')
 await open()
 assert.ok(button(),'missing revision check')
 const project=selected()
 note().value='unsent note'
 note().oninput()
 try{
   global.supabase.from=()=>({
     select(columns){reads.push(columns);return this},
     eq(key,value){reads.push([key,value]);return this},
     maybeSingle(){return reply()}
   })
   reply=()=>({data:{revision:'local'}})
   await button().onclick()
   assert.deepEqual(reads,['revision',['owner_id','owner']])
   assert.ok(a.all().some(x=>x.textContent.includes('Board was current')))
   for(const error of [()=>({error:true}),()=>{throw Error('PRIVATE')}]){
     reply=error
     await button().onclick()
     assert.ok(a.all().some(x=>x.textContent.includes('Could not check for updates')))
     assert.ok(!button().disabled)
   }
   for(const result of [null,{revision:'remote'}]){
     reply=()=>({data:result})
     await button().onclick()
     assert.ok(feedback())
     reply=()=>({error:true})
     await button().onclick()
     assert.ok(feedback())
     assert.equal(note().value,'unsent note')
     d.nodes.nav.children[1].onclick()
     assert.ok(feedback())
     d.nodes.nav.children[2].onclick()
     assert.ok(feedback())
     if(selected()!==project)d.nodes.nav.children[1].onclick()
     assert.equal(note().value,'unsent note')
   }
   assert.equal(writes.length,count)
   let finish
   reply=()=>new Promise(resolve=>{finish=resolve})
   const check=button().onclick()
   global.supabase.from=original
   discardAndClose()
   await open()
   finish({data:{revision:'late'}})
   await check
   assert.ok(!feedback())
   assert.equal(writes.length,count)
 }finally{global.supabase.from=original}
}
{
 // Once an update check finds a mismatch, even pending receipt reads and
 // implicit form submissions must leave drafts and cloud data alone.
 const count=writes.length
 const check=()=>a.all().find(x=>x.textContent==='Check for updates').onclick()
 const find=caption=>a.all().find(x=>x.textContent===caption)
 const note=()=>a.all().find(x=>x.children[0]?.placeholder==='Work note')
 const syntax='Check dashboard syntax'
 data={revision:'local',projects:[bridge,{name:'Mio project dashboard',paused:true,
   steps:[syntax],proof:{0:false},history:[]}]}
 await open()
 const input=note().children[0]
 input.value='Keep this draft'
 input.oninput()
 const picker=importer()
 let finish
 picker.files=[{text:()=>new Promise(resolve=>{finish=resolve})}]
 const pending=picker.onchange()
 data.revision='remote'
 await check()
 finish(JSON.stringify(receipt))
 await pending
 assert.equal(writes.length,count,'outdated receipt attempted a save')
 assert.ok(picker.disabled)
 assert.ok(find('Pause').disabled)
 assert.ok(d.nodes.nav.children[0].children[1].disabled)
 assert.ok(note().children[1].disabled)
 note().onsubmit({preventDefault(){}})
 find('Pause').onclick()
 assert.equal(writes.length,count)
 d.nodes.nav.children[2].onclick()
 assert.ok(find('Clear invalid evidence').disabled)
 assert.ok(find('Resume').disabled)
 data.revision='local'
 await check()
 assert.ok(!find('Clear invalid evidence').disabled)
 assert.ok(find('Resume').disabled,'must preserve invalid evidence hold')
 d.nodes.nav.children[1].onclick()
 assert.equal(note().children[0].value,'Keep this draft')
 assert.ok(!importer().disabled)
 note().onsubmit({preventDefault(){}})
 await tick()
 assert.equal(writes.length,count+1)
 assert.equal(writes.at(-1).revision,'local')
 assert.match(data.projects[0].history[0],/Keep this draft/)
 assert.deepEqual(data.projects[0].proof,bridge.proof)
}
{
 // A stale board cannot save. Review drafts from all projects before
 // discarding, including fields hidden by sorting or duplicate labels.
 const count=writes.length
 const review=()=>d.nodes['#draftReview']?.all().map(el=>el.textContent)??[]
 const type=(field,value)=>{field.value=value;field.oninput()}
 const field=label=>a.all().find(x=>x.placeholder===label)
 data={revision:'original',projects:[
   {...empty,steps:['Manual','Manual'],history:['private saved history']},
   {...waiting,name:'Cline bridge',question:'Resume now?'}
 ]}
 await open()
 type(d.nodes.nav.children[0].children[0],'Project draft')
 type(field('Record decision'),'Wait for approval')
 type(field('New milestone'),'Milestone draft')
 d.nodes.nav.children[2].onclick()
 type(field('Open question'),'Which check?')
 type(field('Work note'),'<b>Unsent</b>')
 type(a.all().filter(x=>x.placeholder==='Evidence for Manual')[1],'Second only')
 data.revision='newer'
 const before=structuredClone(data)
 await a.all().find(x=>x.textContent==='Check for updates').onclick()
 close()
 for(const label of ['Project draft','Resume now?','Wait for approval','Milestone draft',
   'Which check?','<b>Unsent</b>','Second only','Project 1 · Mio project dashboard · Milestone 2 · Manual',
   'Project 2 · Cline bridge'])assert.ok(review().includes(label),'missing draft context '+label)
 assert.ok(!review().includes('private saved history'))
 d.nodes['#keep'].onclick()
 assert.deepEqual(review(),[''])
 assert.equal(field('Work note').value,'<b>Unsent</b>')
 type(field('Work note'),'Replacement')
 dialog.oncancel({preventDefault(){}})
 assert.ok(review().includes('Replacement'))
 assert.ok(!review().includes('<b>Unsent</b>'))
 d.nodes['#leave'].onclick()
 assert.deepEqual(review(),[''])
 assert.deepEqual(data,before)
 assert.equal(writes.length,count)
 await open()
 close()
 assert.equal(dialog.open,false)
}
{
 // Refresh a stale snapshot without closing, writing or transferring a draft
 // to a different project. A draft may appear while the read is in flight.
 const count=writes.length
 const find=caption=>a.all().find(x=>x.textContent===caption)
 const check=()=>find('Check for updates')
 const reload=()=>find('Reload latest board')
 const note=()=>a.all().find(x=>x.placeholder==='Work note')
 const original=global.supabase.from
 data={revision:'old',projects:[empty,bridge]}
 await open()
 assert.ok(!reload()||reload().hidden)
 data={revision:'new',projects:[bridge,waiting]}
 await check().onclick()
 assert.ok(reload()&&!reload().hidden,'missing stale board reload')
 const reads=[]
 let reply
 try{
   global.supabase.from=()=>({
     select(columns){reads.push(columns);return this},
     eq(key,value){reads.push([key,value]);return this},
     maybeSingle(){return reply()}
   })
   for(const result of [{error:true},{data:null},{data:{projects:[waiting]}},
     {data:{revision:'bad',projects:[null]}}]){
     reply=()=>result
     await reload().onclick()
     assert.equal(selected(),empty.name)
     assert.ok(find('Pause').disabled)
     assert.ok(!reload().disabled)
     assert.ok(a.all().some(x=>x.textContent.includes('Could not reload')))
   }
   let finish
   reply=()=>new Promise(resolve=>{finish=resolve})
   const pending=reload().onclick()
   assert.ok(check().disabled&&reload().disabled)
   const n=reads.length
   await check().onclick()
   await reload().onclick()
   note().value='Keep this note'
   note().oninput()
   d.nodes.nav.children[2].onclick()
   assert.ok(reload().disabled)
   finish({data:structuredClone(data)})
   await pending
   assert.equal(selected(),bridge.name)
   assert.ok(find('Pause').disabled)
   await reload().onclick()
   assert.equal(reads.length,n,'hidden draft should prevent a reload')
   d.nodes.nav.children[1].onclick()
   assert.equal(note().value,'Keep this note')
   note().value=''
   note().oninput()
   reply=()=>({data:structuredClone(data)})
   await reload().onclick()
   assert.deepEqual(reads.slice(n),['projects,revision',['owner_id','owner']])
   assert.equal(writes.length,count)
   assert.equal(dialog.open,true)
   assert.ok(!reload()||reload().hidden)
   assert.ok(find('Retry now?'))
   assert.ok(!find('Pause').disabled)
 }finally{global.supabase.from=original}
 await answer('Answer and pause','Reviewed')
 assert.equal(writes.length,count+1)
 assert.equal(writes.at(-1).revision,'new')
 assert.ok(data.projects[1].paused)
 assert.deepEqual(data.projects[0],bridge)
}
})
