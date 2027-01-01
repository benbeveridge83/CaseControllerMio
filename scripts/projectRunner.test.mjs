import {spawnSync} from 'node:child_process'
import {copyFileSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {run} from './projectRunner.mjs'
import report from './projectTestReporter.mjs'
function sample(){
 return [
 {name:'Mio project dashboard',steps:['Check dashboard syntax','Check decisions, revisions and receipts'],history:[],proof:{}},
 {name:'Private SMS alerts',priority:true,steps:['Check preset messages with a simulated provider'],history:[],proof:{}}
 ]
}
test('orders by priority and skips completed jobs on restart',()=>{
 const board=sample()
 const result=run(board,()=> 'passed')
 assert.equal(result.changes[0].name,board[1].name)
 assert.equal(result.changes.length,3)
 assert.equal(run(result.projects,assert.fail).changes.length,0)
 assert.deepEqual(board,sample())
})
test('timeout retries once, failures block only that project',()=>{
 let n=0
 const r=run(sample(),()=>++n<=2?'timeout':'passed')
 assert.equal(n,4)
 assert.ok(r.projects[1].question)
 assert.equal(r.changes[2].status,'passed')
 assert.equal(run(r.projects,assert.fail).changes.length,0)
})
test('ignores unrecognized commands, ambiguous names and paused projects',()=>{
 const a=sample()
 a[0].paused=true
 a.push(structuredClone(a[1]),{name:'node some-file',steps:['anything']})
 assert.equal(run(a,assert.fail).changes.length,0)
})

test('CLI checks the pilot checkout even when launched from another directory',()=>{
 const board={revision:'same',projects:[{...sample()[0],steps:['Check dashboard syntax']}]}
 const invoke=input=>{
   const r=spawnSync(process.execPath,[fileURLToPath(new URL('./projectRunner.mjs',import.meta.url))],{
     cwd:fileURLToPath(new URL('.',import.meta.url)),input:JSON.stringify(input),
     encoding:'utf8',timeout:10000
   })
   assert.equal(r.status,0,r.stderr||r.stdout)
   return JSON.parse(r.stdout)
 }
 const result=invoke(board)
 assert.equal(result.changes.length,1)
 assert.match(result.projects[0].proof[0],/^src\/aiProjects\.js passed/)
 assert.equal(result.revision,board.revision)
 assert.deepEqual(invoke(result),{...result,changes:[]})
})

test('a malformed project cannot trigger a substring match or prevent other checks',()=>{
 for(const patch of [{steps:'Check dashboard syntax'},{history:null},{proof:[]},{proof:null}]){
   const [dashboard,other]=sample()
   const board=[null,{...dashboard,...patch},other]
   const result=run(board,file=>{
     assert.equal(file,'scripts/projectSms.test.mjs')
     return 'passed'
   })
   assert.deepEqual(result.projects.slice(0,2),board.slice(0,2))
   assert.equal(result.changes.length,1)
 }
})

test('history distinguishes a successful retry from a repeated timeout',()=>{
 for(const outcome of ['passed','timeout']){
   let attempts=0
   const result=run([sample()[1]],()=>++attempts===1?'timeout':outcome)
   const p=result.projects[0]
   assert.equal(attempts,2)
   assert.match(p.history[0],/timeout.*retry.*(passed|timeout)/)
   assert.equal(p.run.status,outcome)
   if(outcome==='timeout'){
     assert.match(p.question,/timed out twice/)
     assert.deepEqual(p.proof,{})
   }else assert.ok(p.proof[0])
   assert.deepEqual(run(result.projects,assert.fail),{projects:result.projects,changes:[]})
 }
})

test('invalid evidence blocks the job once without replacing the original value',()=>{
 for(const value of ['  ',true,{},[],null,0]){
   const [dashboard,other]=sample()
   dashboard.proof={0:'already checked',1:value}
   const result=run([dashboard,other],file=>{
     assert.equal(file,'scripts/projectSms.test.mjs')
     return 'passed'
   })
   const blocked=result.projects[0]
   assert.deepEqual(blocked.proof,dashboard.proof)
   assert.match(blocked.question,/Check decisions, revisions and receipts.*invalid evidence/)
   assert.equal(blocked.run.status,'blocked')
   assert.match(blocked.history[0],/invalid evidence/)
   assert.equal(result.projects[1].run.status,'passed')
   assert.deepEqual(run(result.projects,assert.fail),{projects:result.projects,changes:[]})
   for(const hold of [{paused:true},{question:'waiting'}]){
     assert.equal(run([{...dashboard,...hold}],assert.fail).changes.length,0)
   }
 }
})

test('projects unavailable in the dashboard cannot run or receive proof',()=>{
 const [dashboard]=sample()
 for(const patch of [
   {steps:[...dashboard.steps,{}]}, {history:[null]}, {priority:'false'},
   {question:false}, {run:{status:'passed'}}, {next:[]}
 ]){
   const projects=[{...dashboard,...patch}]
   assert.deepEqual(run(projects,assert.fail),{projects,changes:[]})
 }
})

test('failure feedback uses fixed reasons and keeps the project on hold',async()=>{
 const summary=(counts,file)=>({type:'test:summary',data:{file,success:false,counts}})
 for(const [counts,reason] of [
   [{failed:1,cancelled:0},'One or more tests failed'],
   [{failed:0,cancelled:1},'Tests were canceled'],
   [{failed:1,cancelled:1},'Tests failed and others were canceled'],
   [{failed:0,cancelled:0},'Test process reported a failure outside the test results'],
   [null,'Test process failed without a file summary']
 ]){
   const events=[{type:'test:fail',data:{name:'PRIVATE_NAME',details:{error:'PRIVATE_ERROR'}}}]
   if(counts)events.push(summary(counts,'PRIVATE_PATH'))
   events.push(summary(counts??{failed:1}))
   const verdict=(await Array.fromAsync(report(events))).join('')
   const [dashboard]=sample()
   const held=run([dashboard],()=>verdict)
   const [p]=held.projects
   assert.equal(held.changes.length,1)
   assert.equal(held.changes[0].status,'failed')
   assert.equal(p.run.status,'failed')
   assert.deepEqual(p.proof,{})
   assert.ok(p.question.includes(reason),p.question)
   assert.ok(p.history[0].includes(reason),p.history[0])
   assert.doesNotMatch(JSON.stringify(held),/PRIVATE/)
   assert.deepEqual(run(held.projects,assert.fail),{projects:held.projects,changes:[]})
 }
})

test('CLI withholds proof for failed or incomplete tests until reviewed and rerun',t=>{
 const cwd=mkdtempSync(join(tmpdir(),'project-check-'))
 t.after(()=>rmSync(cwd,{recursive:true,force:true}))
 mkdirSync(join(cwd,'scripts'))
 mkdirSync(join(cwd,'src'))
 writeFileSync(join(cwd,'src/aiProjects.js'),'const example = true')
 copyFileSync(new URL('./projectRunner.mjs',import.meta.url),join(cwd,'scripts/projectRunner.mjs'))
 copyFileSync(new URL('./projectTestReporter.mjs',import.meta.url),join(cwd,'scripts/projectTestReporter.mjs'))
 copyFileSync(new URL('../src/projectRecord.mjs',import.meta.url),join(cwd,'src/projectRecord.mjs'))
 const file=join(cwd,'scripts/projectBoard.test.cjs')
 const first="const test=require('node:test');test('first',()=>{});"
 function invoke(input,status){
   const r=spawnSync(process.execPath,['scripts/projectRunner.mjs'],{
     cwd,input:JSON.stringify(input),encoding:'utf8',timeout:10000
   })
   assert.equal(r.status,status,r.stderr||r.stdout)
   return JSON.parse(r.stdout)
 }
 const partial=['skip','todo','describe.skip'].map(mode=>first+"test."+mode+"('second',()=>{})")
 const holds=[]
 for(const [source,reason] of [
   ['', 'No file summary'], ["console.log('passed')", 'No file summary'],
   ["process.exit(0)", 'No file summary'],
   [partial[0], 'Skipped'], [partial[1], 'TODO'], [partial[2], 'Skipped'],
   [first+"test.skip('PRIVATE_NAME',()=>{});test.todo('other')", 'Skipped and TODO']
 ]){
   writeFileSync(file,source)
   const board={revision:'unchanged',projects:[sample()[0]]}
   const held=invoke(board,1)
   const p=held.projects[0]
   assert.deepEqual(held.changes,[{name:p.name,step:p.steps[1],status:'incomplete'}])
   assert.equal(p.run.status,'incomplete')
   assert.match(p.history[0],/incomplete/)
   assert.match(p.question,/incomplete.*projectBoard\.test\.cjs/)
   for(const message of [p.history[0],p.question]){
     assert.ok(message.includes(reason),message)
     assert.doesNotMatch(message,/PRIVATE_NAME/)
   }
   assert.deepEqual(p.proof,{})
   assert.equal(held.revision,board.revision)
   holds.push(held)
 }
 // A failed test must keep its failure status even alongside skipped tests.
 writeFileSync(file,first+"test.skip('later');test('PRIVATE_NAME',()=>{throw Error('PRIVATE_ERROR')})")
 const failed=invoke({revision:'unchanged',projects:[sample()[0]]},1)
 assert.equal(failed.projects[0].run.status,'failed')
 assert.match(failed.projects[0].question,/One or more tests failed/)
 assert.match(failed.projects[0].history[0],/One or more tests failed/)
 assert.doesNotMatch(JSON.stringify(failed),/PRIVATE/)
 assert.deepEqual(failed.projects[0].proof,{})
 holds.push(failed)
 // The runner executes this suite under its own timeout. Check every hold
 // in process (including zero dispatches), then exercise the shared repaired
 // fixture end to end once instead of spawning the same CLI chain repeatedly.
 for(const {projects} of holds){
   assert.deepEqual(run(projects,assert.fail),{projects,changes:[]})
   const released=structuredClone(projects)
   released[0].question=''
   const calls=[]
   const result=run(released,file=>{calls.push(file);return 'passed'})
   assert.deepEqual(calls,['scripts/projectBoard.test.cjs','src/aiProjects.js'])
   assert.deepEqual(result.changes.map(c=>c.status),['passed','passed'])
   assert.deepEqual(run(result.projects,assert.fail),{projects:result.projects,changes:[]})
 }
 writeFileSync(file,first+"test('second',()=>{})")
 const held=holds.at(-1)
 assert.deepEqual(invoke(held,0),{...held,changes:[]})
 held.projects[0].question=''
 const done=invoke(held,0)
 assert.deepEqual(done.changes.map(c=>c.status),['passed','passed'])
 assert.deepEqual(invoke(done,0),{...done,changes:[]})
})
