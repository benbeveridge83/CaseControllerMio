// Export the locally indexed opinion, not a representation of an official court PDF.
export async function createCaseOpinionPdf(opinion) {
  const {PDFDocument, StandardFonts, rgb} = await import('pdf-lib')
  const pdf=await PDFDocument.create()
  const font=await pdf.embedFont(StandardFonts.TimesRoman)
  const bold=await pdf.embedFont(StandardFonts.TimesRomanBold)
  const safe=value=>Array.from(String(value||'').replace(/\t/g,'    ')).map(ch=>{
    if(ch==='\n'||ch==='\r')return ch
    try{font.encodeText(ch);return ch}catch{return '?'}
  }).join('')
  let page,y
  function newPage(){page=pdf.addPage([612,792]);y=744;page.drawText('Mio · Imported legal text (not an official PDF)',{x:48,y:28,size:9,font,color:rgb(.3,.35,.4)})}
  function line(text,face,size) {
    if(y<54)newPage()
    page.drawText(text,{x:48,y,size,font:face,color:rgb(.12,.15,.2)});y-=size*1.45
  }
  function paragraph(text,face=font,size=11) {
    for(const para of safe(text).split(/\r?\n/)){
      let current=''
      for(const word of para.split(/\s+/)){
        if(!word)continue
        const candidate=current?current+' '+word:word
        if(face.widthOfTextAtSize(candidate,size)<=516){current=candidate;continue}
        if(current)line(current,face,size)
        current=''
        for(const ch of word){
          if(face.widthOfTextAtSize(current+ch,size)>516){line(current,face,size);current=''}
          current+=ch
        }
      }
      line(current,face,size)
    }
  }
  newPage()
  paragraph(opinion.title,bold,17)
  paragraph([opinion.citation,opinion.collection,opinion.court,opinion.decided_on].filter(Boolean).join(' · '))
  paragraph(opinion.source_url);y-=12
  paragraph(opinion.body)
  return pdf.save()
}
