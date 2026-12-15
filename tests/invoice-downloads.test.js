import test from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import JSZip from 'jszip'
import { prepareInvoiceDownload } from '../src/invoiceDownloads.js'
import { transformWithOxc } from 'vite'
import { readFile, writeFile, unlink } from 'node:fs/promises'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

const invoices = [1,2,3].map(id => ({id, matter_id:'m', status:id===1?'draft':'paid'}))
const props = {invoices, matterId:'m', matterNumber:'Case 123', invoiceName:row=>row.id===3?'Trust_Request_3.pdf':'Invoice_1.pdf',
  async renderPdf(row) {
    const pdf=await PDFDocument.create()
    for(let i=0;i<row.id;i++) pdf.addPage([100*row.id+i,600])
    return pdf.save()
  }}
test('combined PDF keeps invoice order and all pages', async()=>{
 const result=await prepareInvoiceDownload({...props,format:'pdf'})
 assert.equal(result.filename,'Invoices_Case_123_3.pdf')
 const pdf=await PDFDocument.load(await result.blob.arrayBuffer())
 assert.deepEqual(pdf.getPages().map(p=>p.getWidth()),[100,200,201,300,301,302])
})
test('ZIP keeps separate, complete PDFs even for repeated invoice numbers',async()=>{
 const result=await prepareInvoiceDownload({...props,format:'zip'})
 const zip=await JSZip.loadAsync(await result.blob.arrayBuffer())
 assert.deepEqual(Object.keys(zip.files),['Invoice_1.pdf','Invoice_1 (2).pdf','Trust_Request_3.pdf'])
 for(const [i,name] of result.names.entries()){
  const pdf=await PDFDocument.load(await zip.file(name).async('uint8array'))
  assert.equal(pdf.getPageCount(),i+1)
 }
})
test('rejects empty, cross-matter, void and failed batches',async()=>{
 for(const patch of [{invoices:[]},{matterId:'other'},{invoices:[{...invoices[0],status:'void'}]},{renderPdf:async r=>r.id===2?null:props.renderPdf(r)}]){
  await assert.rejects(prepareInvoiceDownload({...props,format:'zip',...patch}))
 }
})
test('dashboard supports individual, section, all and clear selection, with no carryover to another matter',async t=>{
 const url=new URL('../src/InvoiceDownloads.jsx',import.meta.url)
 const out=new URL('../src/InvoiceDownloads.test-render.mjs',import.meta.url)
 const {code}=await transformWithOxc(await readFile(url,'utf8'),'InvoiceDownloads.jsx',{jsx:{runtime:'automatic'}})
 await writeFile(out,code)
 t.after(()=>unlink(out))
 const {default:Component}=await import(out)
 const dom=new JSDOM('<div id="root"></div>')
 globalThis.window=dom.window
 globalThis.document=window.document
 globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const root=createRoot(document.querySelector('#root'))
 const render=key=>act(async()=>root.render(React.createElement(Component,{...props,key,matterId:key},checkbox=>
  React.createElement('div',null,checkbox(invoices.slice(1),'Issued'),checkbox([invoices[0]],'Draft')))))
 const get=label=>document.querySelector('[aria-label="'+label+'"]')
 const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(label))
 const click=el=>act(async()=>el.click())
 await render('m')
 assert.ok(button('Combine').disabled && button('ZIP').disabled)
 await click(get('Issued'))
 assert.ok(get('Select all invoices').indeterminate)
 assert.match(document.body.textContent,/2 of 3 selected/)
 assert.ok(!button('Combine').disabled && !button('ZIP').disabled)
 await click(get('Draft'))
 assert.ok(get('Select all invoices').checked)
 assert.match(document.body.textContent,/Includes 1 draft/)
 await click(button('Clear'))
 assert.ok(!get('Issued').checked && !get('Draft').checked)
 await click(get('Select all invoices'))
 assert.ok(get('Issued').checked && get('Draft').checked)
 await render('other')
 assert.ok(button('ZIP').disabled)
 await act(async()=>root.unmount())
 dom.window.close()
})
