import {cleanReplyHtml,plainReplyHtml} from './replyModel.js'
export const SIGNATURE_ACCOUNTS=['ben@beveridgelawfirm.com','service@beveridgelawfirm.com','office@beveridgelawfirm.com','billing@beveridgelawfirm.com']
export function mailTextHtml(value) {
 return plainReplyHtml(value).replace(/https?:\/\/[^\s<]+/g,url=>`<a href="${url}">${url}</a>`)
}
export const signatureMarker='data-mio-signature="true"'
export function signatureHtml(body,signature) {
 const html=cleanReplyHtml(body)
 if(!signature?.html || html.includes(signatureMarker))return html
 return html+`<br><div ${signatureMarker}>${cleanReplyHtml(signature.html)}</div>`
}
export function signaturePreview(body,signature) {
 const html=signatureHtml(body,signature)
 return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"></head><body style="font-family:Arial,sans-serif;font-size:14px">${html}</body></html>`
}
export async function inlineMailImages(value) {
 const attachments=[],seen=new Set()
 let html=cleanReplyHtml(value)
 const images=[...html.matchAll(/src="(data:image\/(png|jpeg|gif);base64,([A-Za-z0-9+/]+=*))"/g)]
 if(images.length>12)throw new Error('Use no more than 12 inline logo images per email.')
 for(const image of images){
  const bytes=Uint8Array.from(atob(image[3]),c=>c.charCodeAt(0))
  if(!bytes.length || bytes.length>300*1024)throw new Error('Each signature image must be no larger than 300 KB. Resize the logo before inserting it.')
  const png=bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71,jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255,gif=String.fromCharCode(...bytes.slice(0,6)).startsWith('GIF8')
  if(!(image[2]==='png'&&png||image[2]==='jpeg'&&jpeg||image[2]==='gif'&&gif))throw new Error('Choose a valid PNG, JPEG or GIF logo.')
  const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join(''),cid=`mio-logo-${hash}@casecontrollermio`
  html=html.replaceAll(image[1],`cid:${cid}`)
  if(!seen.has(cid)){seen.add(cid);attachments.push({'@odata.type':'#microsoft.graph.fileAttachment',name:`mio-logo-${hash}.${image[2]}`,contentType:`image/${image[2]}`,isInline:true,contentId:cid,contentBytes:image[3],size:bytes.length})}
 }
 return {html,attachments}
}
export async function messageWithSignature(message,signature) {
 if(!signature?.html || signature.auto_new===false)return message
 const original=String(message.body?.content||''),html=signatureHtml(String(message.body?.contentType).toLowerCase()==='html'?original:mailTextHtml(original),signature)
 const rendered=await inlineMailImages(html)
 const attachments=[...(message.attachments||[])]
 for(const {size,...file} of rendered.attachments)if(!attachments.some(a=>a.contentId===file.contentId))attachments.push(file)
 return {...message,body:{contentType:'HTML',content:rendered.html},...(attachments.length?{attachments}:{})}
}
