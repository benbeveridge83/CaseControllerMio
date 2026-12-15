export function drawBatesStamp(page,text,font,rgb){
 const {width,height,x,y}=page.getCropBox()
 const inset=Math.min(24,width/12)
 const size=Math.min(9,(width-2*inset)/font.widthOfTextAtSize(text,1))
 const stampWidth=font.widthOfTextAtSize(text,size)
 const left=x+width-inset-stampWidth
 const baseline=y+Math.min(18,height/8)
 page.drawRectangle({x:left-4,y:baseline-3,width:stampWidth+8,height:size+6,color:rgb(1,1,1),opacity:.9})
 page.drawText(text,{x:left,y:baseline,size,font,color:rgb(.1,.1,.1)})
}
