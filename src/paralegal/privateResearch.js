import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
GlobalWorkerOptions.workerSrc = pdfWorker
export const RESEARCH_BUCKET='mio-private-research'
export const RESEARCH_CATEGORIES=['CLE / seminar','Bar article','Legislative update','Appellate brief','Other']
export async function extractResearchPdf(file,progress=()=>{}) {
  if(!file || !/\.pdf$/i.test(file.name)||file.size>20*1024*1024||!file.size)throw new Error('Choose a PDF up to 20 MB.')
  const bytes=new Uint8Array(await file.arrayBuffer())
  if(new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-')throw new Error('The selected file is not a valid PDF.')
  const task=getDocument({data:bytes,isEvalSupported:false})
  try{
    const pdf=await task.promise
    if(pdf.numPages>500)throw new Error('PDFs must contain 500 pages or fewer.')
    const pages=[]
    for(let i=1;i<=pdf.numPages;i++){
      const page=await pdf.getPage(i)
      const content=await page.getTextContent()
      const body=content.items.map(x=>typeof x.str==='string'?x.str+(x.hasEOL?'\n':' '):'').join('').trim().replace(/\u0000/g,'')
      if(body.length>150000)throw new Error('A page contains too much text to index.')
      pages.push({page_number:i,body}); progress(i,pdf.numPages)
      page.cleanup()
    }
    if(!pages.some(p=>p.body.trim().length>10))throw new Error('No searchable text found. OCR scanned PDFs before uploading.')
    return pages
  }finally{await task.destroy()}
}
function check(result){if(result.error)throw new Error(result.error.message);return result.data}
export async function uploadResearchPdf(db,{file,title,category,relatedCase='',issues='',relief=''},progress){
 const {data:{user},error}=await db.auth.getUser();if(error||!user)throw new Error('Sign in first.')
 const pages=await extractResearchPdf(file,progress)
 const id=crypto.randomUUID(),path=user.id+'/'+id+'.pdf'
 let stored=false,created=false
 try{
  check(await db.storage.from(RESEARCH_BUCKET).upload(path,file,{contentType:'application/pdf',upsert:false}));stored=true
  check(await db.from('mio_research_documents').insert({id,title:title.trim().slice(0,240),category,related_case:relatedCase,issues,requested_relief:relief,file_name:file.name.slice(0,255),storage_path:path,page_count:pages.length}));created=true
  for(let i=0;i<pages.length;i+=15)check(await db.from('mio_research_pages').insert(pages.slice(i,i+15).map(p=>({...p,document_id:id}))))
  check(await db.from('mio_research_documents').update({ready:true}).eq('id',id))
  return id
 }catch(e){
  if(created)await db.from('mio_research_documents').delete().eq('id',id)
  if(stored)await db.storage.from(RESEARCH_BUCKET).remove([path])
  throw e
 }
}
export async function originalResearchUrl(db,path,page){
 const data=check(await db.storage.from(RESEARCH_BUCKET).createSignedUrl(path,300))
 return data.signedUrl+'#page='+page
}
