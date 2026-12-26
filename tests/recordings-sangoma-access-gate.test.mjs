import test from 'node:test'
import assert from 'node:assert/strict'
import { assertRecordingsActionScope } from '../lib/recordings/sangomaAccessGate.js'
const denied={code:'RECORDINGS_ACTION_DENIED',statusCode:403}
test('no grants deny all operations except own scope inspection',()=>{
  for(const a of ['list','get','matter','department_summary','sync','capture','assign','archive','suggestions','status'])
    assert.throws(()=>assertRecordingsActionScope(a,[]),denied)
  assert.doesNotThrow(()=>assertRecordingsActionScope('my_scope',[]))
})
test('department-only users may read; record-level scope checks are still required',()=>{
  for(const s of [['personal_injury'],['family_law'],['personal_injury','family_law']]){
    for(const a of ['list','get','matter','department_summary','department_list'])
      assert.doesNotThrow(()=>assertRecordingsActionScope(a,s))
    for(const a of ['sync','capture','assign','archive','predict','suggestions','grant_membership','plaud_authorize','status','unknown'])
      assert.throws(()=>assertRecordingsActionScope(a,s),denied)
  }
})
test('firm-wide grant allows operations; unknown grants do not',()=>{
  assert.doesNotThrow(()=>assertRecordingsActionScope('sync',['*']))
  assert.throws(()=>assertRecordingsActionScope('list',['unknown']),denied)
})
