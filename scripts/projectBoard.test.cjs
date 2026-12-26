const assert=require('node:assert/strict')
class Element {
 textContent=""; children=[]; isConnected=true
 append(x){this.children.push(x)}
 replaceChildren(){this.children=[]}
 setAttribute(){}
 getAttribute(){return 'owner'}
 attachShadow(){return this}
 nodes={}
 querySelector(k){return this.nodes[k]??=new Element()}
 showModal(){}
 close(){}
 all(){return [this,...this.children.flatMap(x=>x.all())]}
}
global.HTMLElement=Element
global.document={createElement:()=>new Element()}
global.customElements={define:(k,c)=>global.Desk=c}
let data
global.localStorage={getItem:()=>data,setItem:(k,v)=>data=v}
global.supabase={from:()=>({
 eq(k,v){if(k==='revision')this.rev=v;return this},select(){return this},
 maybeSingle(){return {data:structuredClone(data)}},
 insert(p){this.p=p;return this},update(p){this.p=p;return this},
 single(){if(data?.revision!==this.rev)return {error:true};data=structuredClone(this.p);return {data}}
})}
eval(require('fs').readFileSync('src/aiProjects.js','utf8').split('\n').slice(1).join('\n'))
const tick=()=>new Promise(r=>setImmediate(r))
async function test(){
const d=new Desk()
d.connectedCallback()
const open=()=>d.nodes['#open'].onclick()
await tick();await open()
const a=d.nodes.article
let file=a.all().find(x=>x.type==='file')
file.files=[{text:async()=>'{}'}]
await file.onchange()
assert(!data)
file.files=[{text:async()=>JSON.stringify({type:'cline-local-v1',input:'A'.repeat(20),echo:'A'.repeat(20),reverse:'A'.repeat(20),at:new Date().toISOString(),resumed:true})}]
await file.onchange()
await tick();await open()
assert(a.all().some(x=>x.textContent.startsWith('66%')))
a.all().find(x=>x.textContent==='Reopen').onclick()
await tick();assert.equal(Object.keys(data.projects[0].proof).length,1)
d.nodes.nav.children[2].onclick()
let ask=a.all().find(x=>x.children[0]?.placeholder==="Open question");ask.children[0].value="Which?";ask.onsubmit({preventDefault(){}});await tick()
let form=a.all().find(x=>x.children[0]?.placeholder==='Record decision')
form.children[0].value='Example'
form.onsubmit({preventDefault(){}})
await tick();await open()
d.nodes.nav.children[2].onclick()
assert(a.all().some(x=>x.textContent.includes('Example')))
data.revision='concurrent'
form=a.all().find(x=>x.children[0]?.placeholder==='Open question')
form.children[0].value='stale'
form.onsubmit({preventDefault(){}})
await tick()
assert.equal(d.nodes['header span'].textContent,'Save unconfirmed')
assert(!data.projects[1].question)
console.log('Dashboard state checks passed')
}
test()
