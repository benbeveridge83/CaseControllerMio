import test from 'node:test'
import assert from 'node:assert/strict'
import {createCloudPeer,coordinateMioCloudLoad} from '../src/mioCloudPeer.js'
test('same-account RAM handoff, different-account isolation, cancellation and fallback',async()=>{
 const channelName='mio-test-'+crypto.randomUUID()
 const owner={id:'A'},rows=[{key:'caseMioExample',raw_value:'saved-only',updated_at:'version'}]
 const source=createCloudPeer({channelName,getSnapshot:()=>({owner:owner.id,ready:true,rows:()=>rows})})
 const target=createCloudPeer({channelName,getSnapshot:()=>({owner:'A',ready:false,rows:()=>[]})})
 const other=createCloudPeer({channelName,getSnapshot:()=>({owner:'B',ready:false,rows:()=>[]})})
 try{
  assert.deepEqual(await target.request('A'),rows)
  assert.deepEqual(await other.request('B',{timeoutMs:20}),[])
  const controller=new AbortController();controller.abort()
  assert.deepEqual(await target.request('A',{signal:controller.signal}),[])
  owner.id='B'
  assert.deepEqual(await target.request('A',{timeoutMs:20}),[])
 }finally{source.close();target.close();other.close()}
})
test('unsupported browser falls back without persistent storage',async()=>{
 const peer=createCloudPeer({Channel:null,getSnapshot:()=>({owner:'A'})})
 assert.deepEqual(await peer.request('A'),[]);peer.close()
})

test('a stalled startup lock falls back, and an aborted account load stays cancelled',async()=>{
 const locks={request(_name,{signal}){
  return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
 }}
 const controller=new AbortController()
 let loads=0
 const load=()=>++loads
 assert.equal(await coordinateMioCloudLoad('A',load,{locks,signal:controller.signal,maxWaitMs:5}),1)
 const cancelled=coordinateMioCloudLoad('B',load,{locks,signal:controller.signal})
 controller.abort()
 await assert.rejects(cancelled,{name:'AbortError'})
 assert.equal(loads,1)
})

test('an offered workspace has its own deadline for receiving the records',async()=>{
 class DelayedSnapshotChannel extends BroadcastChannel {
  postMessage(message){
   if(message.type==='snapshot')setTimeout(()=>super.postMessage(message),100)
   else super.postMessage(message)
  }
 }
 const channelName='mio-test-'+crypto.randomUUID(),rows=[{key:'caseMioSaved',raw_value:'saved'}]
 const source=createCloudPeer({channelName,Channel:DelayedSnapshotChannel,getSnapshot:()=>({owner:'A',ready:true,rows:()=>rows})})
 const target=createCloudPeer({channelName,getSnapshot:()=>({owner:'A',ready:false})})
 try{assert.deepEqual(await target.request('A',{timeoutMs:70,transferTimeoutMs:500}),rows)}
 finally{source.close();target.close()}
})
