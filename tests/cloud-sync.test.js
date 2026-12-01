import test from 'node:test'
import assert from 'node:assert/strict'
import {createMioCloudSync} from '../src/mioCloudSync.js'
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function fixture(options={}){
 const win=new EventTarget(),document=new EventTarget()
 document.hidden=false;document.activeElement=null;document.querySelector=()=>null
 win.document=document;let reloads=0;win.location={reload(){reloads++}}
 const status={owner:'a',phase:'ready',pending:0,pausedPending:0,changedKeys:undefined,reloadRequired:false},saved=new Set()
 let reads=0
 const store={status:()=>status,async checkRemoteChanges(){reads++;return true},subscribeSaved(fn){saved.add(fn);return()=>saved.delete(fn)}}
 const sync=createMioCloudSync({store,win,Channel:null,...options})
 return{win,document,status,sync,saved,get reads(){return reads},get reloads(){return reloads}}
}
test('a cloud version change never reloads the current tab',async()=>{
 const f=fixture();try{await f.sync.check();assert.equal(f.reads,1);assert.equal(f.reloads,0)}finally{f.sync.close()}
})
test('confirmed saves notify same-account tabs without sharing record values',async()=>{
 const channelName='sync-test-'+crypto.randomUUID(),options={Channel:BroadcastChannel,channelName,debounceMs:1}
 const a=fixture(options),b=fixture(options),other=fixture(options);other.status.owner='b'
 try{
  for(const fn of a.saved)fn({owner:'a',key:'caseMioTest'})
  for(let i=0;i<50&&!b.reads;i++)await wait(10)
  assert.equal(b.reads,1);assert.equal(b.reloads,0);assert.equal(other.reads,0);assert.equal(a.reads,0)
 }finally{a.sync.close();b.sync.close();other.sync.close()}
})
test('hidden and unprepared tabs do not check cloud versions',async()=>{
 const f=fixture();try{
  f.document.hidden=true;await f.sync.check();assert.equal(f.reads,0)
  f.document.hidden=false;f.status.phase='prepared';await f.sync.check();assert.equal(f.reads,0)
 }finally{f.sync.close()}
})
