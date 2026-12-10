import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {transformWithOxc} from 'vite'
import {JSDOM} from 'jsdom'
import React,{act} from 'react'
test('signature settings independently save Ben and Office and preview both logo images',async()=>{
 const dom=new JSDOM('<div id="root"></div>',{url:'https://mio.test/'});for(const k of ['window','document','Event','HTMLElement'])globalThis[k]=dom.window[k];globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const path=new URL('../src/email/.signature-settings-test.mjs',import.meta.url),rows=new Map(),png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII='
 const db={from:table=>{assert.equal(table,'mio_email_signatures');return {select:async()=>({data:[...rows.values()]}),upsert:row=>({select:()=>({single:async()=>{rows.set(row.account_email,row);return {data:row}}})})}}}
 const source=(await fs.readFile(new URL('../src/email/EmailSignatureSettings.jsx',import.meta.url),'utf8')).replace("import './emailDashboard.css'",'')
 await fs.writeFile(path,(await transformWithOxc(source,'EmailSignatureSettings.jsx',{jsx:{runtime:'automatic'}})).code)
 const {createRoot}=await import('react-dom/client'),root=createRoot(document.getElementById('root'))
 try{
  const {default:Settings}=await import(path.href)
  await act(async()=>{root.render(React.createElement(Settings,{db,userId:'owner'}));await new Promise(r=>setTimeout(r,5))})
  const editor=document.querySelector('[aria-label="Formatted signature"]'),button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent===label)
  await act(async()=>{editor.innerHTML=`<p>Ben personal</p><img src="data:image/png;base64,${png}"><img src="data:image/png;base64,${png}"><p>Confidentiality notice</p>`;editor.dispatchEvent(new Event('input',{bubbles:true}))})
  assert.equal((document.querySelector('iframe').getAttribute('srcdoc').match(/<img /g)||[]).length,2)
  await act(async()=>{button('Save signature for ben').click();await new Promise(r=>setTimeout(r,40))})
  const select=document.querySelector('[aria-label="Signature sending account"]')
  await act(async()=>{select.value='office@beveridgelawfirm.com';select.dispatchEvent(new Event('change',{bubbles:true}))})
  assert.equal(editor.innerHTML,'','Office does not inherit Ben’s footer')
  await act(async()=>{editor.innerHTML='<p>Office Team</p>';editor.dispatchEvent(new Event('input',{bubbles:true}))})
  await act(async()=>{button('Save signature for office').click();await new Promise(r=>setTimeout(r,40))})
  assert.equal(rows.size,2);assert.match(rows.get('ben@beveridgelawfirm.com').html,/Ben personal/);assert.equal(rows.get('office@beveridgelawfirm.com').html,'<p>Office Team</p>')
 }finally{await act(async()=>root.unmount());await fs.unlink(path);dom.window.close()}
})
