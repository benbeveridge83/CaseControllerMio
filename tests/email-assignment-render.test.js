import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {transformWithOxc} from 'vite'
import {JSDOM} from 'jsdom'
import React,{act} from 'react'
test('row selectors support predictive client search, manual sender selection, clear and automatic reset',async()=>{
 const dom=new JSDOM('<div id="root"></div>',{url:'https://mio.test/'});for(const k of ['window','document','Event','HTMLElement'])globalThis[k]=dom.window[k];globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const choiceFile=new URL('../src/email/.choice-test.mjs',import.meta.url),assignmentFile=new URL('../src/email/.assignment-render-test.mjs',import.meta.url)
 await fs.writeFile(choiceFile,(await transformWithOxc(await fs.readFile(new URL('../src/email/SearchChoice.jsx',import.meta.url),'utf8'),'SearchChoice.jsx',{jsx:{runtime:'automatic'}})).code)
 const source=(await fs.readFile(new URL('../src/email/EmailAssignment.jsx',import.meta.url),'utf8')).replace("'./SearchChoice.jsx'","'./.choice-test.mjs'")
 await fs.writeFile(assignmentFile,(await transformWithOxc(source,'EmailAssignment.jsx',{jsx:{runtime:'automatic'}})).code)
 const {createRoot}=await import('react-dom/client')
 const root=createRoot(document.getElementById('root')),changes=[]
 try{
  const {default:Assignment}=await import(assignmentFile.href)
  const props={message:{id:'email',subject:'Subject',from:'client@example.test',matches:[{matterId:'m1'}]},options:[{value:'m1',label:'Adams, Jane — Divorce'},{value:'m2',label:'Adams, Jane — Modification'},{value:'m3',label:'Brown, John — Divorce'}],peopleFor:()=>[{value:'person:witness',label:'Witness — Expert',kind:'person'}],onAssign:async(m,patch)=>changes.push(patch)}
  await act(async()=>root.render(React.createElement(Assignment,props)))
  const inputs=document.querySelectorAll('[role=combobox]'),set=Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set
  await act(async()=>{inputs[0].focus();set.call(inputs[0],'Adams Modification');inputs[0].dispatchEvent(new Event('input',{bubbles:true}))})
  const options=document.querySelectorAll('[role=option]');assert.equal(options.length,1);assert.match(options[0].textContent,/Modification/)
  await act(async()=>options[0].querySelector('button').click());assert.equal(changes.at(-1).matter_id,'m2');assert.equal(changes.at(-1).sender_mode,'auto')
  await act(async()=>inputs[1].focus())
  const person=[...document.querySelectorAll('[role=option] button')].find(b=>b.textContent==='Witness — Expert')
  await act(async()=>person.click());assert.equal(changes.at(-1).sender_ref,'person:witness')
  await act(async()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Use automatic matches').click());assert.equal(changes.at(-1).matter_mode,'auto')
 }finally{await act(async()=>root.unmount());await Promise.all([fs.unlink(choiceFile),fs.unlink(assignmentFile)]);dom.window.close()}
})
