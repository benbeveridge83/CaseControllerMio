import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {transformWithOxc} from 'vite'
import {JSDOM} from 'jsdom'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
test('archive confirmation keeps failed rows selected, preserves matter choice and only queues billing after verified saves',async()=>{
 const dom=new JSDOM('<div id="root"></div>',{url:'https://mio.test/'})
 for(const key of ['window','document','HTMLElement','Event'])globalThis[key]=dom.window[key]
 globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const path=new URL('../src/email/.email-archive-ui-test.mjs',import.meta.url)
 await fs.writeFile(path,(await transformWithOxc(await fs.readFile(new URL('../src/email/EmailArchive.jsx',import.meta.url),'utf8'),'EmailArchive.jsx',{jsx:{runtime:'automatic'}})).code)
 const root=createRoot(document.getElementById('root')),saves=[],queued=[]
 const messages=['one','two'].map(id=>({id,subject:id,accountEmail:'ben@example.test',matches:[{matterId:'m1'}]}))
 let fail=true
 const service={saveConversation:async(message,matter,path)=>{saves.push({message,matter,path});if(message.id==='two'&&fail)throw new Error('OneDrive unavailable');return {count:1,saved:1,results:[{record:{id:message.id,payload:{}},alreadySaved:false}]}}}
 try {
  const {default:Archive}=await import(path.href)
  await act(async()=>{root.render(React.createElement(Archive,{messages,matters:[{id:'m1',name:'Divorce',clients:{first_name:'Jane',last_name:'Client'}}],service,defaultsFor:()=> 'All Matters/Jane',onSaved:(...args)=>queued.push(args),onClose:()=>{}}))})
  assert.equal(document.querySelector('[role=dialog]').getAttribute('aria-label'),'Save email PDFs')
  assert.ok(document.body.textContent.includes('Attachments are listed, not embedded'))
  const click=label=>[...document.querySelectorAll('button')].find(b=>b.textContent===label).click()
  await act(async()=>{click('Save selected PDFs');await new Promise(r=>setTimeout(r,10))})
  assert.equal(saves.length,2);assert.equal(queued.length,1)
  assert.equal(document.querySelectorAll('input[type=checkbox]')[0].checked,false);assert.equal(document.querySelectorAll('input[type=checkbox]')[1].checked,true)
  assert.match(document.querySelector('[role=alert]').textContent,/OneDrive unavailable/)
  fail=false
  await act(async()=>{click('Save selected PDFs');await new Promise(r=>setTimeout(r,10))})
  assert.equal(queued.length,2);assert.equal(saves[2].message.id,'two');assert.equal(saves[2].path,'All Matters/Jane')
 } finally {await act(async()=>root.unmount());await fs.unlink(path);dom.window.close()}
})
