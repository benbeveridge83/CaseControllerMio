import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {replenishmentFingerprint,claimReplenishmentSend,finishReplenishmentClaim,releaseUnstartedReplenishmentClaim} from '../src/mioReplenishmentClaims.js';
test('fingerprint stable for invoice order and changes for financial state',async()=>{
 const input={matterId:'m1',kind:'new',trust:1000,target:5000,amount:2000,
   invoices:[{id:'a',balance:1200},{id:'b',balance:800}]};
 const first=await replenishmentFingerprint(input);
 assert.match(first,/^[a-f0-9]{64}$/);
 assert.equal(first,await replenishmentFingerprint({...input,invoices:input.invoices.slice().reverse()}));
 assert.notEqual(first,await replenishmentFingerprint({...input,trust:999}));
});
test('claim never overwrites an existing send fingerprint',async()=>{
 const noMatch={eq(){return this},is(){return this},select(){return this},maybeSingle:async()=>({data:null,error:null})};
 const table={insert:()=>({select:()=>({single:async()=>({data:null,error:{code:'23505'}})})}),update:()=>noMatch};
 const db={from:()=>table};
 await assert.rejects(()=>claimReplenishmentSend(db,{userId:'u',matterId:'m',fingerprint:'a'.repeat(64),kind:'new'}),/already started/);
});
test('claim completion rejects unsupported status',async()=>{
 await assert.rejects(()=>finishReplenishmentClaim({}, {status:'claimed'}),/Invalid claim completion state/);
});
test('pre-send failure can be reclaimed, but a sent claim remains reserved',async()=>{
 let status='claimed';
 const query={eq(field,value){if(field==='status')this.expected=value;return this},is(){return this},select(){return this},async maybeSingle(){if(status!==this.expected)return {data:null,error:null};status=this.patch.status;return {data:{status},error:null}}};
 const db={from:()=>({insert:()=>({select:()=>({single:async()=>({data:null,error:{code:'23505'}})})}),update(patch){return Object.assign(Object.create(query),{patch})}})};
 const claim={userId:'u',matterId:'m',fingerprint:'a'.repeat(64),kind:'reminder'};
 assert.equal(await releaseUnstartedReplenishmentClaim(db,claim),true);
 assert.equal(status,'failed_before_send');
 assert.equal((await claimReplenishmentSend(db,claim)).status,'claimed');
 status='sent';
 await assert.rejects(()=>claimReplenishmentSend(db,claim),/already started/);
 assert.equal(await releaseUnstartedReplenishmentClaim(db,claim),false);
});
