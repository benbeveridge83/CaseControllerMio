import {test} from 'node:test'
import assert from 'node:assert/strict'
import {run} from './projectRunner.mjs'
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
