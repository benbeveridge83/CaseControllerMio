import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import {PDFDocument,PDFRawStream,decodePDFRawStream} from 'pdf-lib'
import {productionBatesSettings,productionFileGroups,productionZip} from '../src/portal/productionDownloads.js'

const requests=[{id:'r1',request_number:'1',request_text:'Produce your statements.'},{id:'r2',request_number:'2(a)',request_text:'Produce your receipts.'},{id:'r3',request_number:'3',request_text:'Produce your invoices.'}]
const answers=[{request_id:'r1',client_answer:'April and May attached.',client_comments:'PRIVATE comment'},{request_id:'r2',client_answer:'See attached receipt.'}]
const wordXml=async(zip,name)=>{
 const docx=await JSZip.loadAsync(await zip.file(name).async('uint8array'))
 return docx.file('word/document.xml').async('string')
}
const asUpload=(id,request_id,filename,bytes)=>({id,request_id,filename,size_bytes:bytes.length,status:'ready',url:`data:application/octet-stream;base64,${Buffer.from(bytes).toString('base64')}`})

test('production ZIP preserves originals and lists request-numbered filenames',async()=>{
 const bytes=new Uint8Array([1,2,3])
 const files=[asUpload('a','r1','Statements.pdf',bytes),asUpload('b','r1','statements.pdf',bytes),asUpload('c','removed','other.txt',bytes),{request_id:'r2',filename:'pending.pdf',status:'uploading'}]
 const groups=productionFileGroups(requests,files)
 const blob=await productionZip({title:'First RFP',requests,answers,groups},()=>{})
 const zip=await JSZip.loadAsync(await blob.arrayBuffer())
 assert.deepEqual(Object.keys(zip.files),['RFP 1 - Statements.pdf','RFP 1 - statements (2).pdf','RFP Unassigned - other.txt','Production log.docx'])
 assert.deepEqual(await zip.file('RFP 1 - Statements.pdf').async('uint8array'),bytes)
 const log=await wordXml(zip,'Production log.docx')
 assert.match(log,/<w:tbl>/)
 assert.match(log,/Request No\./)
 assert.match(log,/Client files/)
 assert.match(log,/2\(a\).*pending\.pdf \(upload not confirmed\)/)
 assert.match(log,/No files uploaded/)
})

test('Bates ZIP uses the same stamped ranges in the Word responses and the production log',async()=>{
 const source=await PDFDocument.create();source.addPage();source.addPage()
 const pdfBytes=await source.save(),nativeBytes=new TextEncoder().encode('Native receipt')
 const files=[asUpload('a','r1','Statements.pdf',pdfBytes),asUpload('b','r2','Receipt.txt',nativeBytes)]
 const groups=productionFileGroups(requests,files),bates=productionBatesSettings('C-',10)
 const blob=await productionZip({title:'First RFP',requests,answers,groups,bates},()=>{})
 const zip=await JSZip.loadAsync(await blob.arrayBuffer())
 assert.deepEqual(await zip.file('Originals/RFP 1 - Statements.pdf').async('uint8array'),pdfBytes)
 assert.deepEqual(await zip.file('Originals/RFP 2(a) - Receipt.txt').async('uint8array'),nativeBytes)
 const stamped=await PDFDocument.load(await zip.file('Bates copies/RFP 1 - Statements.pdf - C-000010.pdf').async('uint8array'))
 const cover=await PDFDocument.load(await zip.file('Bates copies/RFP 2(a) - Receipt.txt - C-000012.pdf').async('uint8array'))
 assert.equal(stamped.getPageCount(),2)
 assert.equal(cover.getPageCount(),1)
 for(const [pdf,labels] of [[stamped,['C-000010','C-000011']],[cover,['C-000012']]]){
  const streams=pdf.context.enumerateIndirectObjects().flatMap(([,object])=>object instanceof PDFRawStream?[Buffer.from(decodePDFRawStream(object).decode()).toString()]:[])
  for(const label of labels)assert(streams.some(stream=>stream.includes(Buffer.from(label).toString('hex').toUpperCase())))
 }
 const responses=await wordXml(zip,'Responses to Requests for Production.docx')
 const log=await wordXml(zip,'Production log.docx')
 assert.match(responses,/REQUEST FOR PRODUCTION NO. 1: Produce your statements\./)
 assert.match(responses,/April and May attached\./)
 assert.match(responses,/See Bates numbers C-000010 through C-000011\./)
 assert.match(responses,/See Bates number C-000012\./)
 assert.doesNotMatch(responses,/PRIVATE/)
 assert.match(log,/Statements\.pdf — C-000010 through C-000011/)
 assert.match(log,/Receipt\.txt — C-000012.*Stamped cover sheet/)
})

test('ZIP creation rejects incomplete files so it cannot return a partial production',async()=>{
 const file=asUpload('a','r1','Statements.pdf',new Uint8Array([1]))
 file.size_bytes=3
 await assert.rejects(productionZip({title:'RFP',requests,answers,groups:productionFileGroups(requests,[file])},()=>{}),/incomplete/)
 assert.throws(()=>productionBatesSettings('« invalid »',1),/prefix/)
 assert.throws(()=>productionBatesSettings('BATES-',0),/starting number/)
})

test('mixed RFP response reuses only selected Bates ranges without producing extra copies',async()=>{
 const bytes=new Uint8Array([1,2,3])
 const files=['a','b','c','d'].map(id=>asUpload(id,id==='d'?'r2':'r1',id+'.txt',bytes))
 const answer={request_id:'r2',rfp_status:'The requested items were attached to a prior response',prior_file_ids:['c','a'],client_answer:'Additional explanation.'}
 const groups=productionFileGroups(requests,files,[answer])
 const blob=await productionZip({title:'RFP',requests,answers:[answer],groups,bates:productionBatesSettings('C-',1)},()=>{})
 const zip=await JSZip.loadAsync(await blob.arrayBuffer())
 assert.equal(Object.keys(zip.files).filter(n=>n.startsWith('Originals/')&&n.endsWith('.txt')).length,4)
 const xml=await wordXml(zip,'Responses to Requests for Production.docx')
 const response=xml.split('Produce your receipts.').at(-1)
 assert.match(response,/Responsive documents are provided with this response/)
 assert.match(response,/See Bates number C-000004/)
 assert.match(response,/Previously provided in response to Request No. 1 — a.txt \(Bates C-000001\)/)
 assert.match(response,/c.txt \(Bates C-000003\)/)
 assert.match(response,/Additional explanation/)
 assert.doesNotMatch(response,/C-000002/)
 const log=await wordXml(zip,'Production log.docx')
 assert.match(log,/Previously provided — RFP 1 - c.txt — C-000003/)
 assert.throws(()=>productionFileGroups(requests,files.slice(1),[answer]),/unavailable/)
})
