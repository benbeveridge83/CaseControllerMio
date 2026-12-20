import {priorFiles,priorText} from './priorProduction.js'
import {fileExtension,fileStem} from './discoveryFileNames.js'
import {clientResponseText} from './discoveryResponseReview.js'
import {drawBatesStamp} from '../discovery/batesStamp.js'

function safeName(value){
 return String(value||'').normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,'_').trim().replace(/[. ]+$/,'')
}

export function productionFileGroups(requests,files,answers=[]){
 const groups=new Map(requests.map((request,index)=>[request.id,{
  requestId:request.id,number:String(request.request_number||index+1),files:[],pending:[]
 }]))
 const unassigned={number:'Unassigned',files:[],pending:[]}
 const usedNames=new Set()
 for(const file of files){
  const group=groups.get(file.request_id)||unassigned
  if(file.status!=='ready'){
   group.pending.push(file.filename)
   continue
  }
  const original=safeName(file.filename)||'Document'
  const base=`RFP ${safeName(group.number).slice(0,32)||'Unassigned'} - ${fileStem(original)}`.slice(0,205)
  const extension=fileExtension(original)
  let name=base+extension
  for(let copy=2;usedNames.has(name.toLowerCase());copy++)name=`${base} (${copy})${extension}`
  usedNames.add(name.toLowerCase())
  group.files.push({...file,name})
 }
 // Keep the original objects so stamping later also updates each reference.
 const ready=new Map([...groups.values()].flatMap(g=>g.files.map(f=>[f.id,f])))
 for(const answer of answers){
  const group=groups.get(answer.request_id)
  if(group&&answer.prior_file_ids?.length){
   group.references=priorFiles({requests,files},answer).map(f=>ready.get(f.id))
  }
 }
 return [...groups.values(),...(unassigned.files.length||unassigned.pending.length?[unassigned]:[])]
}

export async function productionLog(title,groups){
 const {exportDiscoveryTableDocx}=await import('../discovery/documents.js')
 const rows=groups.map(({number,files,pending,references=[]})=>[number,[
  ...files.map(file=>file.bates?`${file.name} — ${batesRange(file.bates)}\n${file.bates.kind}: ${file.bates.filename}`:file.name),
  ...references.map(f=>`Previously provided — ${f.name}${f.bates?` — ${batesRange(f.bates)}`:''}`),
  ...pending.map(name=>`${name} (upload not confirmed)`),
  ...(!files.length&&!pending.length&&!references.length?['No files uploaded']:[])
 ]])
 const bytes=await exportDiscoveryTableDocx('Production log',title,rows)
 return new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'})
}

const batesRange=({start,end})=>start===end?start:`${start} through ${end}`

async function uploadedBytes(file){
 let bytes
 try{
  const response=await fetch(file.url,{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'})
  if(response.ok)bytes=await response.arrayBuffer()
 }catch{}
 if(!bytes)throw new Error(`Could not download ${file.name}. Retry to create the complete ZIP.`)
 if(bytes.byteLength!==Number(file.size_bytes))throw new Error(`The download for ${file.name} was incomplete. Retry to create the complete ZIP.`)
 return bytes
}

async function productionRendition(file,bytes,pdfLib){
 const {PDFDocument}=pdfLib
 const extension=fileExtension(file.name).toLowerCase()
 try{
  if(extension==='.pdf'){
   const pdf=await PDFDocument.load(bytes)
   if(pdf.getPageCount())return {pdf,kind:'Stamped PDF'}
  }
  if(['.jpg','.jpeg','.png'].includes(extension)){
   const pdf=await PDFDocument.create()
   const image=extension==='.png'?await pdf.embedPng(bytes):await pdf.embedJpg(bytes)
   const page=pdf.addPage([612,792]),{width,height}=image.scaleToFit(540,690)
   page.drawImage(image,{x:(612-width)/2,y:(792-height)/2,width,height})
   return {pdf,kind:'Stamped image rendition'}
  }
 }catch{} // Keep unreadable or encrypted originals and identify them with a cover sheet.
 const {buildRfpCoverPdf,createRfpCoverDraft}=await import('../manualRfpPreparation.js')
 const sheet=createRfpCoverDraft({id:file.id,file_name:file.name,file_size:file.size_bytes})
 sheet.description='The original client upload is included in the Originals folder.'
 return {pdf:await buildRfpCoverPdf(sheet,{showType:false,showSize:false},pdfLib),kind:'Stamped cover sheet'}
}

export function productionBatesSettings(prefix,start){
 const number=Number(start),label=String(prefix).trim()
 if(!/^[A-Za-z0-9 _.-]{0,30}$/.test(label))throw new Error('Use up to 30 letters, numbers, spaces, periods, hyphens or underscores for the Bates prefix.')
 if(!Number.isSafeInteger(number)||number<1||number>999999999)throw new Error('Enter a Bates starting number from 1 through 999,999,999.')
 return {prefix:label,start:number}
}

async function batesResponses(title,requests,answers,groups){
 const {exportDiscoveryDocx}=await import('../discovery/documents.js')
 const answersByRequest=new Map(answers.map(answer=>[answer.request_id,answer]))
 const groupsByRequest=new Map(groups.map(group=>[group.requestId,group]))
 return exportDiscoveryDocx({title:'Responses to Requests for Production',preamble:['DRAFT — ATTORNEY REVIEW BEFORE SERVICE',title],requests:requests.map((request,index)=>{
  const files=groupsByRequest.get(request.id)?.files||[]
  const start=files[0]?.bates?.start,end=files.at(-1)?.bates?.end
  const reference=start?(start===end?`See Bates number ${start}.`:`See Bates numbers ${start} through ${end}.`):''
  const answer=answersByRequest.get(request.id)
  const prior=priorFiles({requests,files:groups.flatMap(g=>g.files)},answer)
  const response=prior.length?[files.length?'Responsive documents are provided with this response.':'',reference,priorText(prior),answer.client_answer].filter(Boolean).join('\n\n')
   :[clientResponseText(answer)||'[No written client response]',reference].filter(Boolean).join('\n\n')
  return {id:request.id,type:'rfp',number:request.request_number||index+1,request:request.request_text,response}
 })})
}

export async function productionZip({title,requests,answers,groups,bates},onProgress){
 const {default:JSZip}=await import('jszip')
 const files=groups.flatMap(group=>group.files)
 const pdfLib=bates?await import('pdf-lib'):null
 let pageNumber=bates?.start
 const zip=new JSZip()
 for(const [index,file] of files.entries()){
  onProgress(index+1,files.length)
  const bytes=await uploadedBytes(file)
  zip.file((bates?'Originals/':'')+file.name,bytes)
  if(bates){
   const {pdf,kind}=await productionRendition(file,bytes,pdfLib)
   const font=await pdf.embedFont(pdfLib.StandardFonts.Helvetica)
   const label=page=>bates.prefix+String(page).padStart(6,'0')
   const first=label(pageNumber)
   for(const page of pdf.getPages())drawBatesStamp(page,label(pageNumber++),font,pdfLib.rgb)
   const stampedName=`${file.name} - ${first}.pdf`
   file.bates={start:first,end:label(pageNumber-1),kind,filename:stampedName}
   zip.file('Bates copies/'+stampedName,await pdf.save())
  }
 }
 if(bates)zip.file('Responses to Requests for Production.docx',await batesResponses(title,requests,answers,groups))
 zip.file('Production log.docx',await (await productionLog(title,groups)).arrayBuffer())
 return zip.generateAsync({type:'blob',compression:'STORE',streamFiles:true})
}

export function productionDownloadName(title,kind){
 const label=(safeName(title)||'Requests for Production').slice(0,125)
 const suffix={zip:'Client files.zip',bates:'Bates production.zip',log:'Production log.docx'}
 return `${label} - ${suffix[kind]}`
}
