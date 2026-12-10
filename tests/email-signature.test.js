import test from 'node:test'
import assert from 'node:assert/strict'
import {cleanReplyHtml} from '../lib/email/replyModel.js'
import {inlineMailImages,signatureHtml,signaturePreview,messageWithSignature} from '../lib/email/signatureModel.js'
import {signGraphMail,loadServerSignature} from '../lib/email/signatureServer.js'
import {graphRequest} from '../lib/paralegal/microsoft/graph.js'
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII='
const gif='R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const footer={html:`<p style="font-family:Arial;font-size:14px">Benjamin Beveridge<br>281-407-0961</p><p><img src="data:image/png;base64,${png}" width="160"><img src="data:image/gif;base64,${gif}" width="180"></p><p><em>When four days a month isn't enough</em></p><p><em>CONFIDENTIALITY NOTICE: Private communication.</em></p>`,auto_new:true,auto_reply:true}
test('safe formatting preserves both logos, contact information and disclaimer without scripts or unsafe CSS',()=>{
 const safe=cleanReplyHtml(footer.html+'<script>alert(1)</script><img src="javascript:alert(1)" onerror="alert(1)"><div style="background-image:url(https://evil.test);position:fixed;color:#ff0000" onclick="evil()">text</div>')
 assert.equal((safe.match(/<img /g)||[]).length,2);assert.ok(safe.includes('font-family:Arial;font-size:14px'));assert.ok(safe.includes('color:#ff0000'));assert.ok(!/script|onerror|onclick|background-image|position:fixed|javascript:/.test(safe))
 const link='<a href="https://example.test/private?a=1&amp;b=2">sign</a>';assert.ok(cleanReplyHtml(cleanReplyHtml(link)).includes('a=1&amp;b=2'));assert.ok(!cleanReplyHtml(link).includes('&amp;amp;'))
})
test('private link precedes the shared full footer; both images become inline attachments and insertion is idempotent',async()=>{
 const body='<p>Hello,</p><p>Review and sign:<a href="https://mio.test/private?token=abc">Private signing link</a></p>'
 const html=signatureHtml(body,footer);assert.equal(signatureHtml(html,footer),html)
 const preview=signaturePreview(body,footer);assert.ok(preview.indexOf('Private signing link')<preview.indexOf('Benjamin Beveridge'));assert.ok(preview.includes('CONFIDENTIALITY NOTICE'));assert.equal((preview.match(/<img /g)||[]).length,2)
 const out=await messageWithSignature({body:{contentType:'HTML',content:body}},footer)
 assert.equal(out.attachments.length,2);assert.ok(out.attachments.every(f=>f.isInline&&f.contentId&&f.contentBytes));assert.equal((out.body.content.match(/src="cid:/g)||[]).length,2)
 const repeated=await messageWithSignature(out,footer);assert.equal(repeated.attachments.length,2);assert.equal(repeated.body.content,out.body.content)
 await assert.rejects(inlineMailImages('<img src="data:image/png;base64,YWJj">'),/valid PNG/)
})
test('all Graph sendMail workflows use the signature for the actual From mailbox without borrowing Ben’s',async()=>{
 const looked=[],requests=[],signatures={'ben@beveridgelawfirm.com':footer,'office@beveridgelawfirm.com':{html:'<p>Office team</p>',auto_new:true}}
 const signatureFor=async account=>{looked.push(account);return signatures[account]}
 const accessToken='x.'+Buffer.from(JSON.stringify({upn:'ben@beveridgelawfirm.com'})).toString('base64url')+'.x'
 const fetchImpl=async(url,options)=>{requests.push(JSON.parse(options.body));return new Response('',{status:202})}
 const send=async(from)=>graphRequest({accessToken,path:'/me/sendMail',method:'POST',env:{SUPABASE_SERVICE_ROLE_KEY:'synthetic'},applyMailSignature:values=>signGraphMail({...values,signatureFor}),body:{message:{...(from?{from:{emailAddress:{address:from}}}:{}),subject:'Please sign',body:{contentType:'Text',content:'Private signing link\nhttps://mio.test/token'},toRecipients:[{emailAddress:{address:'signer@example.test'}}]},saveToSentItems:true},fetchImpl})
 await send();await send('office@beveridgelawfirm.com');await send('service@beveridgelawfirm.com')
 assert.equal(requests[0].message.attachments.length,2);assert.match(requests[0].message.body.content,/Benjamin Beveridge/)
 assert.match(requests[1].message.body.content,/Office team/);assert.ok(!requests[1].message.body.content.includes('Benjamin Beveridge'))
 assert.equal(requests[2].message.body.content,'Private signing link\nhttps://mio.test/token');assert.deepEqual(looked,['ben@beveridgelawfirm.com','office@beveridgelawfirm.com','service@beveridgelawfirm.com'])
})
test('signature storage failures block sending before a provider request; unknown accounts have no fallback',async()=>{
 const db={from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({error:new Error('offline')})})})})}
 await assert.rejects(loadServerSignature('ben@beveridgelawfirm.com',{db}),/not submitted/)
 assert.equal(await loadServerSignature('unknown@example.test',{db}),null)
 const message={body:{contentType:'Text',content:'Hello'}};assert.equal(await messageWithSignature(message,{...footer,auto_new:false}),message)
})

test('plain-text signing and intake URLs stay clickable when a footer converts them to HTML',async()=>{
 const result=await messageWithSignature({body:{contentType:'Text',content:'Review and sign:\nhttps://mio.test/private?a=1&b=2'}},footer)
 assert.ok(result.body.content.includes('href="https://mio.test/private?a=1&amp;b=2"'))
})
