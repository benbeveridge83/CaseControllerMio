const initial = () => [
  ['Cline bridge', ['Check local echo and reversal','Verify GitHub follow-up','Test restart recovery']],
  ['Private SMS alerts',['Choose provider and destination','Test delivery','Verify reply routing']],
  ...['Texas appellate research','Court filing inventory','Tyler e-filing','Recording imports','Mobile tools','SEO monitoring','E-signature updates','Trust accounting'].map(name=>[name,[]])
].map(([name,steps],i)=>({name,steps,proof:{},history:[],question:i===1?'Which SMS service should handle alerts? Enter the provider only.':''}))

class ProjectDesk extends HTMLElement {
  connectedCallback(){
    if(this.shadowRoot)return
    const root=this.attachShadow({mode:'open'})
    root.innerHTML=`<style>
    :host{font:14px/1.5 system-ui;color:#18344b}button,input{font:inherit;border:1px solid #c6d6dc;border-radius:7px;padding:8px 12px;background:white;color:inherit}
    button{cursor:pointer;font-weight:600}button:hover,button:focus-visible{outline:2px solid #2bb5a3}
    #open,form button{background:#125853;color:white}#open{position:fixed;bottom:14px;left:14px;z-index:1000}
    dialog{width:min(960px,92vw);height:78vh;border:0;padding:0;border-radius:14px;color:inherit}dialog::backdrop{background:#09213888}
    header,form,section{display:flex;align-items:center;gap:8px}header{justify-content:space-between;padding:16px 22px;background:#123048;color:white}header button{background:transparent}
    main{display:grid;grid-template-columns:32% 1fr;height:calc(100% - 74px)}nav,article{padding:18px;overflow:auto;overflow-wrap:anywhere}nav{background:#eef4f6}nav button{display:block;width:100%;text-align:left;margin:6px 0}
    [aria-current=true]{border-color:#147b71;background:#daf4ed}small{display:block;font-weight:400;color:#466578}
    input{min-width:0;flex:1}form,section{margin:12px 0}progress{accent-color:#147b71;width:100%}h2{margin:0}h3{margin-bottom:4px}section{justify-content:space-between}aside{background:#fff5dc;padding:12px;border-radius:8px}
    @media(max-width:640px){main{display:block}nav{max-height:160px}dialog{height:90vh}form{flex-wrap:wrap}}
    </style><button id="open">AI Projects</button><dialog aria-label="AI Projects"><header><strong>AI Projects</strong><span></span><button>Close</button></header><main><nav></nav><article></article></main></dialog>`
    const q=s=>root.querySelector(s)
    const key='projects.v1.'+this.getAttribute('owner')
    let projects,raw,index=0
    q('#open').onclick=()=>{
      q('dialog').showModal()
      try{
        raw=localStorage.getItem(key)
        projects=raw?JSON.parse(raw):initial()
        render()
      }catch{q('article').textContent='Unable to load local records.'}
    }
    q('header button').onclick=()=>q('dialog').close()
    function save(event){
      try{
        if(localStorage.getItem(key)!==raw)throw Error()
        projects[index].history.unshift(new Date().toLocaleString()+' · '+event)
        const next=JSON.stringify(projects)
        localStorage.setItem(key,next)
        raw=next
      }catch{
        index=0
        q('dialog').close()
        alert('Changes could not be saved. Check storage or another tab, then reopen AI Projects.')
        return
      }
      render()
    }
    function add(parent,tag,value){
      const el=document.createElement(tag)
      el.textContent=value
      parent.append(el)
      return el
    }
    function form(parent,label,action,caption='Add'){
      const f=add(parent,'form',''),input=add(f,'input','')
      input.placeholder=label
      input.setAttribute('aria-label',label)
      input.maxLength=500
      input.required=true
      add(f,'button',caption)
      f.onsubmit=e=>{e.preventDefault();if(input.value.trim())action(input.value.trim())}
    }
    function status(p){
      const done=Object.keys(p.proof).length
      return (p.question?'Question · ':'')+(p.steps.length?Math.floor(100*done/p.steps.length)+'% · '+done+'/'+p.steps.length:'Needs review')
    }
    function render(){
      const nav=q('nav'),a=q('article'),p=projects[index]
      nav.replaceChildren()
      a.replaceChildren()
      q('header span').textContent=projects.length+' projects · '+projects.filter(x=>x.question).length+' questions'
      form(nav,'New project',name=>{
        projects.push({name,steps:[],history:[],proof:{}})
        index=projects.length-1
        save('Project added')
      })
      projects.forEach((x,i)=>{
        const b=add(nav,'button',x.name)
        b.setAttribute('aria-current',String(index===i))
        add(b,'small',status(x))
        b.onclick=()=>{index=i;render();a.scrollTop=0}
      })
      add(a,'small','Saved in this browser only. Keep secrets and client data out. SMS disconnected.')
      add(a,'h2',p.name)
      add(a,'strong',status(p))
      if(p.steps.length){
        const bar=add(a,'progress','')
        bar.max=p.steps.length
        bar.value=Object.keys(p.proof).length
      }
      if(p.question){
        const box=add(a,'aside',p.question)
        form(box,'Record decision',v=>{const question=p.question;p.question='';save(question+' — '+v)},'Answer')
      }else form(a,'Open question',v=>{p.question=v;save('Asked · '+v)})
      add(a,'h3','Milestones')
      add(a,'small','Equal weight. Record evidence after checking each result.')
      p.steps.forEach((step,i)=>{
        const row=add(a,'section',(p.proof[i]?'✓ ':'')+step)
        if(p.proof[i]){
          add(row,'button','Reopen').onclick=()=>{delete p.proof[i];save('Reopened · '+step)}
          add(a,'small',p.proof[i])
        }else if(index===0&&i===0){
          add(a,'small','Run node scripts/cline-bridge-pilot.mjs --local in the bridge checkout. Import the JSON below. Checks content only, not origin.')
          const file=add(a,'input','')
          file.type='file'
          file.accept='.json'
          file.onchange=async()=>{
            const selected=file.files[0]
            if(!selected)return
            try{
              if(selected.size>2048)throw Error()
              const r=JSON.parse(await selected.text())
              if(projects[index]!==p||!file.isConnected)return
              if(r.type!=='cline-local-v1'||typeof r.input!=='string'||!/^[A-F0-9]{20}$/.test(r.input)||r.echo!==r.input||r.reverse!==[...r.input].reverse().join('')||new Date(r.at).toISOString()!==r.at)throw Error()
              p.proof[i]='Local receipt · '+r.at
              save(p.proof[i])
            }catch{add(a,'aside','Invalid pilot receipt. Progress unchanged.')}
          }
        }else form(a,'Evidence for '+step,v=>{p.proof[i]=v;save(step+' · '+v)},'Verify')
      })
      form(a,'New milestone',v=>{p.steps.push(v);save('Added · '+v)})
      add(a,'h3','Activity')
      form(a,'Work note',v=>save(v))
      p.history.forEach(v=>add(a,'p',v))
    }
  }
}
customElements.define('mio-project-desk',ProjectDesk)
