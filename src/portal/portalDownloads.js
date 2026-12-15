export function openPortalDownload(result,{sameTab=false}={}){
 if(result.url){
  if(!sameTab){window.open(result.url,'_blank','noopener,noreferrer');return}
  const link=document.createElement('a')
  link.href=result.url
  link.download=result.draft?.filename||result.filename||'Discovery-document'
  link.click()
  return
 }
 if(!result.file_base64)throw new Error('The file download could not be prepared.')
 const bytes=Uint8Array.from(atob(result.file_base64),c=>c.charCodeAt(0))
 downloadPortalBlob(new Blob([bytes],{type:result.content_type}),result.filename||'Discovery-document')
}

export function downloadPortalBlob(blob,filename){
 const url=URL.createObjectURL(blob),link=document.createElement('a')
 link.href=url
 link.download=filename
 link.click()
 setTimeout(()=>URL.revokeObjectURL(url),30000)
}
