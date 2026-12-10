import { digest } from './archiveModel.js'
export function printableBody(body) {
  if (String(body.contentType).toLowerCase() !== 'html') return String(body.content || '')
  const doc = new DOMParser().parseFromString(body.content || '', 'text/html')
  doc.querySelectorAll('script,style,head,iframe,object').forEach(node=>node.remove())
  doc.querySelectorAll('br').forEach(node=>node.replaceWith('\n'))
  doc.querySelectorAll('p,div,tr,blockquote,li,h1,h2,h3').forEach(node=>node.append('\n'))
  doc.querySelectorAll('td,th').forEach(node=>node.append(' | '))
  return (doc.body.textContent || '').replace(/\u00a0/g,' ').replace(/\n[ \t]+/g,'\n').replace(/\n{4,}/g,'\n\n\n').trim()
}
export async function makeArchivePdf(raw, identity, attachmentNames = [], fontBytes) {
  const { PDFDocument, rgb } = await import('pdf-lib')
  const { default: fontkit } = await import('@pdf-lib/fontkit')
  const pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit)
  const font = await pdf.embedFont(fontBytes, {subset:true})
  const stamp = new Date(identity.date); pdf.setCreationDate(stamp); pdf.setModificationDate(stamp)
  pdf.setTitle(identity.subject); pdf.setAuthor(identity.from.address); pdf.setProducer('Case Controller Mio'); pdf.setCreator('Mio email archive')
  const list = values => values.map(p=>p.name ? `${p.name} <${p.address}>` : p.address).join('; ') || '—'
  const text = [identity.subject,`From: ${list([identity.from])}`,`To: ${list(identity.to)}`,`CC: ${list(identity.cc)}`,`Message date: ${stamp.toLocaleString('en-US',{timeZone:'America/Chicago'})} Central (${stamp.toISOString()})`,`Source mailbox: ${identity.accountEmail}`,`Message-ID: ${identity.internetMessageId || '(not supplied)'}`,`Attachments (listed, not embedded): ${attachmentNames.join('; ') || 'None'}`,'',printableBody(raw.body)] .join('\n')
  if (text.length>1500000) throw new Error('This email is too large to render safely. Save it from Outlook instead.')
  const supported = new Set(font.getCharacterSet())
  const width=512,size=10,lineHeight=14
  let page, y=0, pages=0
  function nextPage() { if (++pages>600) throw new Error('This email exceeds the PDF page limit.'); page=pdf.addPage([612,792]);y=745; page.drawText(`Email archive · ${pages}`,{x:50,y:30,size:8,font,color:rgb(.35,.35,.35)}) }
  nextPage()
  for (const paragraph of text.replace(/\r\n?/g,'\n').split('\n')) {
    let line=''
    // Character wrapping also handles long URLs; unsupported glyphs are visibly replaced.
    for (let char of paragraph) {
      if (char==='\t') char='    '
      if ([...char].some(c => !supported.has(c.codePointAt(0)))) char='?'
      if (font.widthOfTextAtSize(line+char,size)>width && line) { if(y<55) nextPage();page.drawText(line,{x:50,y,size,font});y-=lineHeight;line='' }
      line+=char
    }
    if(y<55) nextPage(); if(line) page.drawText(line,{x:50,y,size,font});y-=lineHeight
  }
  const bytes = await pdf.save({useObjectStreams:true})
  if(bytes.length>20000000) throw new Error('The generated PDF exceeds the 20 MB archive limit.')
  return {bytes,hash:await digest(bytes)}
}
