import test from 'node:test'
import assert from 'node:assert/strict'
import handler from '../lib/projectSms.mjs'

test('only authorized preset messages reach the fixed recipient', async t=>{
  const id='a'.repeat(32)
  const send=async (body,token=id)=>{
    const res={setHeader(){},status(n){this.code=n;return this},json(data){return [this.code,data.status]}}
    return handler({method:'POST',headers:{authorization:'Bearer '+token},body},res)
  }
  const event={event:'question'}
  const mock=t.mock.method(globalThis,'fetch',async (_,options)=>{
    assert.equal(options.body.get('To'),'+12025550123')
    assert.match(options.body.get('Body'),/decision/)
    return {ok:true,json:async()=>({sid:'mock',status:'queued'})}
  })
  process.env.MIO_PROJECT_SMS_TOKEN=''
  assert.equal((await send(event))[0],503)
  process.env.MIO_PROJECT_SMS_TOKEN=id
  process.env.MIO_TWILIO_API_SECRET=''
  assert.equal((await send(event,'wrong'))[0],401)
  assert.equal((await send({...event,to:'other'}))[0],400)
  assert.equal((await send({event:'custom'}))[0],400)
  assert.equal((await send(event))[0],503)
  Object.assign(process.env,{MIO_PROJECT_SMS_TO:'+12025550123',MIO_TWILIO_API_KEY:'SK'+id,
    MIO_TWILIO_API_SECRET:'mock',MIO_TWILIO_ACCOUNT_SID:'AC'+id,MIO_TWILIO_SERVICE_SID:'MG'+id})
  assert.deepEqual(await send(event),[202,'accepted'])
  assert.equal((await send(event))[0],429)
  assert.equal(mock.mock.callCount(),1)
})
