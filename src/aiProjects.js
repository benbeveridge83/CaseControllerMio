import {supabase} from './supabaseClient'
import {isReadableProject,projectJobs,checkHold} from './projectRecord.mjs'
const initial = () => [
  ['Cline bridge', ['Check local echo and reversal','Verify GitHub follow-up','Test restart recovery']],
  ['Private SMS alerts',['Configure Twilio messaging service','Test delivery','Verify reply routing']],
  ...['Texas appellate research','Court filing inventory','Tyler e-filing','Recording imports','Mobile tools','SEO monitoring','E-signature updates','Trust accounting'].map(name=>[name,[]])
].map(([name,steps])=>({name,steps,proof:{},history:[],question:''}))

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
    aside form,.naming{flex-wrap:wrap}aside form input,.naming small{flex-basis:100%}aside form button+button,.naming button+button{background:white;color:#125853;border-color:#125853}
    button:disabled{cursor:not-allowed;background:#e4e9ec;color:#455664;outline:none}
    details{margin-top:16px}summary{cursor:pointer;font-weight:600}details p{white-space:pre-wrap}
    .proof{margin:0 0 12px;color:#466578}.proof summary,.jump{color:#125853}
    .reopen{flex-wrap:wrap;margin-bottom:4px}.reopen div{display:flex;flex-wrap:wrap;gap:6px}
    .jump{display:block;max-width:100%;margin-top:8px;text-align:left;overflow-wrap:anywhere}
    [tabindex="-1"]:focus{outline:2px solid #147b71;outline-offset:4px}
    @media(max-width:640px){main{display:block}nav{max-height:160px}dialog{height:90vh}form{flex-wrap:wrap}}
    #discard{width:min(380px,80vw);height:auto;padding:20px}#discard section{flex-wrap:wrap;margin-bottom:0}
    #draftReview{max-height:40vh;overflow:auto;overflow-wrap:anywhere}
    #draftReview details{margin-top:8px}#draftReview summary{color:#125853}
    #keep{background:#125853;color:white}
    </style><button id="open">AI Projects</button><dialog aria-label="AI Projects"><header><strong>AI Projects</strong><span></span><button>Close</button></header><main><nav></nav><article></article></main></dialog>
    <dialog id="discard" aria-labelledby="leaveTitle" aria-describedby="leaveHint">
      <h2 id="leaveTitle">Discard local edits?</h2>
      <p id="leaveHint">Reopening reloads the board. Copy any unsent drafts or unconfirmed edits first. Closing won’t cancel a save already in progress.</p>
      <div id="draftReview"></div>
      <section><button id="keep" autofocus>Keep editing</button><button id="leave">Discard and close</button></section>
    </dialog>`
    const q=s=>root.querySelector(s)
    const key='projects.v1.'+this.getAttribute('owner')
    const owner_id=this.getAttribute('owner')
    const table=()=>supabase.from('mio_project_boards')
    const launcher=q('#open'),dialog=q('dialog')
    const title=launcher.textContent
    let projects,revision,index=0,busy=false,unseenFailure=false,unconfirmed=''
    // Each read creates new project objects. Never serialize a draft or key it
    // by a name or question that another project can share.
    const decisions=new WeakMap()
    const questions=new WeakMap(),notes=new WeakMap()
    // The board array owns the new project name. Each project owns its milestone name.
    const names=new WeakMap()
    // Milestones are append-only. Match the same index used by proof, even
    // when two labels are identical. Drafts never enter the saved project.
    const evidenceDrafts=new WeakMap()
    function draftsFor(p){
      if(!evidenceDrafts.has(p))evidenceDrafts.set(p,new Map())
      return evidenceDrafts.get(p)
    }
    let pendingReceipt
    // Keep a stale-board warning across project switches. A load or save
    // replaces this state so a late response cannot label a newer board.
    let freshness
    // Track only controls that can write. A revision check must leave
    // navigation, draft inputs and existing milestone holds intact.
    const writeControls=new Map()
    function writeControl(el,blocked=false){
      writeControls.set(el,blocked)
      el.disabled=blocked||!!freshness?.stale
      return el
    }
    function writeButton(parent,caption,action){
      const button=writeControl(add(parent,'button',caption))
      if(action)button.onclick=()=>{
        if(!button.disabled&&!busy&&dialog.open&&button.isConnected)action()
      }
      return button
    }
    function notice(message){
      writeControls.clear()
      freshness=undefined
      pendingReceipt=undefined
      q('nav').replaceChildren()
      q('article').replaceChildren()
      q('header span').textContent=message
    }
    launcher.onclick=async()=>{
      if(!dialog.open)dialog.showModal()
      // Rejoin a pending request. Never start a second read over an unsaved edit.
      if(busy)return
      if(unseenFailure){
        unseenFailure=false
        launcher.textContent=title
        return
      }
      busy=true
      projects=[]
      unconfirmed=''
      notice('Loading…')
      try{
        const {data,error}=await table().select('projects,revision').eq('owner_id',owner_id).maybeSingle()
        if(error)throw error
        revision=data?.revision
        const legacy=!data&&localStorage.getItem(key)
        projects=data?data.projects:initial()
        render(true)
        if(legacy){
          const button=add(q('nav'),'button','Import previous browser board')
          button.onclick=()=>{
            try{
              const old=JSON.parse(legacy)
              if(!Array.isArray(old)||!old.length||!old.every(isReadableProject))throw Error()
              projects=old
              index=orderedProjects()[0].i
              save('Imported previous browser board')
            }catch{button.textContent='Cannot read browser board'}
          }
        }
      }catch{
        notice('Cloud unavailable')
        add(q('article'),'p','Close and reopen to retry. No records were replaced.')
      }finally{busy=false}
    }
    // Closing reloads on the next open. Check every project, including drafts
    // hidden by navigation or a receipt, without serializing any of them.
    const discard=q('#discard')
    function cancelReceipt(){
      if(pendingReceipt){
        pendingReceipt.feedback.textContent='Receipt check canceled. Choose the file again to retry.'
        pendingReceipt=undefined
      }
    }
    // Use the same read-only review as a failed save. Rebuild on each
    // close so hidden drafts are visible and cleared fields stay gone.
    const review=q('#draftReview')
    function reviewDrafts(){
      review.replaceChildren()
      if(unconfirmed){
        add(review,'h3','Save unconfirmed')
        add(review,'p',unconfirmed)
      }
      showDrafts(review)
      review.scrollTop=0
    }
    function hasDrafts(){
      return Array.isArray(projects)&&(names.has(projects)||projects.some(p=>
        names.has(p)||decisions.has(p)||questions.has(p)||notes.has(p)||evidenceDrafts.get(p)?.size))
    }
    function requestClose(){
      // Cancel even if the user later returns to the same file input.
      cancelReceipt()
      if(unconfirmed||hasDrafts()){
        reviewDrafts()
        discard.showModal()
      }else dialog.close()
    }
    q('header button').onclick=requestClose
    dialog.oncancel=e=>{e.preventDefault();requestClose()}
    function dismissReview(){
      review.replaceChildren()
      discard.close()
    }
    discard.oncancel=e=>{e.preventDefault();dismissReview()}
    q('#keep').onclick=dismissReview
    q('#leave').onclick=()=>{dismissReview();dialog.close()}
    async function save(event){
      if(busy)return
      busy=true
      notice('Saving…')
      let attemptedRevision
      try{
        projects[index].history.unshift(new Date().toISOString()+' · '+event)
        const patch={projects,revision:crypto.randomUUID()}
        attemptedRevision=patch.revision
        const write=revision?table().update(patch).eq('owner_id',owner_id).eq('revision',revision):table().insert({...patch,owner_id})
        const {data,error}=await write.select('revision').single()
        if(error||data?.revision!==patch.revision)throw Error()
        revision=data.revision
        render()
      }catch{
        unconfirmed='Project '+(index+1)+' · '+projects[index].name+' · '+event
        if(discard.open)reviewDrafts()
        notice('Save unconfirmed')
        // Keep the attempted edit in the dialog only, without persisting or retrying it.
        flagClosedDraft()
        add(q('article'),'p','The board may have changed elsewhere. Copy this edit before reopening to reload the cloud version.')
        add(q('article'),'p',unconfirmed)
        if(attemptedRevision)offerConfirmation(attemptedRevision)
        showDrafts(q('article'))
      }finally{busy=false}
    }
    // Navigation is unavailable during recovery. Keep other drafts readable
    // here without adding them to the attempted edit or a newer revision.
    function showDrafts(parent){
      showUnsent(parent,decisions,'decisions')
      showUnsent(parent,questions,'questions')
      showUnsent(parent,notes,'work notes')
      showUnsent(parent,names,'milestone names')
      if(names.has(projects)){
        const panel=add(parent,'details','')
        add(panel,'summary','Copy unsent project name before reloading')
        add(panel,'p',names.get(projects))
      }
      showUnsentEvidence(parent)
    }
    function showUnsent(parent,drafts,label){
      let panel
      projects.forEach((p,i)=>{
        const draft=drafts.get(p)
        if(!draft)return
        if(!panel){
          panel=add(parent,'details','')
          add(panel,'summary','Copy unsent '+label+' before reloading')
          add(panel,'small','These drafts are only in this window. Reloading clears them.')
        }
        add(panel,'h3','Project '+(i+1)+' · '+p.name)
        if(drafts===decisions)add(panel,'small',p.question)
        add(panel,'p',draft)
      })
    }
    function showUnsentEvidence(parent){
      let panel
      projects.forEach((p,i)=>{
        evidenceDrafts.get(p)?.forEach((draft,j)=>{
          if(!panel){
            panel=add(parent,'details','')
            add(panel,'summary','Copy unsent evidence before reloading')
            add(panel,'small','These drafts are only in this window. Reloading clears them.')
          }
          add(panel,'h3','Project '+(i+1)+' · '+p.name+' · Milestone '+(j+1)+' · '+p.steps[j])
          add(panel,'p',draft)
        })
      })
    }
    function flagClosedDraft(){
      if(dialog.open)return
      unseenFailure=true
      launcher.textContent=title+' · Save unconfirmed'
    }
    // The write may have committed before the connection dropped. Check only
    // its owner and revision. Never retry an edit or replace a newer board.
    function offerConfirmation(attemptedRevision){
      const button=add(q('article'),'button','Check save status')
      const feedback=add(q('article'),'small','Checks the saved revision without sending your edit again.')
      feedback.setAttribute('role','status')
      button.onclick=async()=>{
        if(busy||!dialog.open||!button.isConnected)return
        busy=true
        button.disabled=true
        feedback.textContent='Checking save status…'
        try{
          const {data,error}=await table().select('revision').eq('owner_id',owner_id)
            .eq('revision',attemptedRevision).maybeSingle()
          if(error)throw error
          if(data?.revision!==attemptedRevision){
            feedback.textContent='The current revision does not match this edit. Copy it before reloading.'
            flagClosedDraft()
            return
          }
          revision=attemptedRevision
          render()
          unconfirmed=''
          if(discard.open){
            reviewDrafts()
            add(review,'p','Save confirmed.')
          }
          q('header span').textContent='Save confirmed · '+q('header span').textContent
        }catch{
          feedback.textContent='Could not check the saved revision. Try again or copy your edit before reloading.'
          flagClosedDraft()
        }finally{
          button.disabled=false
          busy=false
        }
      }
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
      writeButton(f,caption)
      f.onsubmit=e=>{
        e.preventDefault()
        if(!freshness?.stale&&input.value.trim())action(input.value.trim(),e.submitter)
      }
      return f
    }
    // Drafts never change scheduling. Only the submitted field is consumed,
    // and its value is already shown by save() if the write is unconfirmed.
    function draftForm(parent,p,drafts,label,action,caption){
      const f=form(parent,label,(value,submitter)=>{
        drafts.delete(p)
        action(value,submitter)
      },caption)
      bindDraft(f,p,drafts)
      return f
    }
    function bindDraft(f,p,drafts){
      const field=f.children[0]
      field.value=drafts.get(p)??''
      field.oninput=()=>{
        if(field.value)drafts.set(p,field.value)
        else drafts.delete(p)
      }
    }
    function nameForm(parent,owner,label,validate,append,canSchedule){
      let warning
      const f=form(parent,label,(value,submitter)=>{
        if(busy||!dialog.open||!f.isConnected)return
        const problem=validate(value)
        if(!problem){
          const pause=submitter?.value==='pause'
          if(pause&&!canSchedule?.(value))return
          names.delete(owner)
          return append(value,pause)
        }
        if(!warning){
          warning=add(f,'small','')
          warning.setAttribute('role','alert')
        }
        warning.textContent=problem
      })
      bindDraft(f,owner,names)
      f.className='naming'
      if(!canSchedule)return
      const field=f.children[0],remember=field.oninput
      const pause=writeButton(f,'Add and pause')
      pause.value='pause'
      const hint=add(f,'small','')
      hint.setAttribute('role','status')
      function preview(){
        const value=field.value.trim()
        const eligible=value&&!validate(value)&&canSchedule(value)
        pause.hidden=!eligible
        writeControl(pause,!eligible)
        hint.textContent=eligible?'Add makes this check eligible on the next cycle. Add and pause holds all automatic checks for this project until you resume.':''
        hint.hidden=!eligible
      }
      field.oninput=()=>{remember();if(warning)warning.textContent='';preview()}
      preview()
    }
    function hasEvidence(p,i){
      return typeof p.proof[i]==='string'&&p.proof[i].trim().length>0
    }
    function invalidEvidence(p,i){
      return Object.hasOwn(p.proof,i)&&!hasEvidence(p,i)
    }
    function completed(p){
      return p.steps.filter((_,i)=>hasEvidence(p,i)).length
    }
    function showProof(a,proof,i){
      if(proof.length<=240&&!/[\r\n]/.test(proof))return add(a,'small',proof)
      const panel=add(a,'details','')
      panel.className='proof'
      add(panel,'summary','Evidence for milestone '+(i+1))
      add(panel,'p',proof)
    }
    // Archives are display-only. Eligibility and progress read only p.proof.
    const archiveMarker='\nPrevious evidence\n'
    function showActivity(a,event){
      const split=event.indexOf(archiveMarker)
      if(split<0)return add(a,'p',event)
      const heading=event.slice(0,split)
      if(!/^\S+ · (?:Reopened|Cleared invalid evidence)(?: and paused)? · Milestone \d+ · /.test(heading)
        &&!/^\S+ · Archived unmatched evidence · Position \d+$/.test(heading))return add(a,'p',event)
      const panel=add(a,'details','')
      panel.className='archive'
      add(panel,'summary',heading+' · View previous evidence')
      add(panel,'p',event.slice(split+archiveMarker.length))
    }
    function status(p){
      const done=completed(p)
      return (p.paused?'Paused · ':p.question?'Question · ':p.priority?'Priority · ':'')+(p.steps.length?Math.floor(100*done/p.steps.length)+'% · '+done+'/'+p.steps.length:'Needs review')
    }
    function receiptInput(a,p,echo,restart){
      const resumeOnly=!!p.proof[echo]
      const openedAtRevision=revision
      add(a,'small',resumeOnly
        ?'Import a resumed bridge receipt to verify restart recovery. Mio checks the contents only.'
        :'Import the local echo and reversal receipt. A resumed receipt also verifies restart recovery. Mio checks the contents only.')
      const file=writeControl(add(a,'input',''))
      file.type='file'
      file.accept='.json'
      file.setAttribute('aria-label',resumeOnly?'Resumed bridge receipt':'Local bridge receipt')
      const feedback=add(a,'small','')
      feedback.setAttribute('role','status')
      file.onchange=async()=>{
        const selected=file.files[0]
        if(!selected)return
        file.value=''
        const current=()=>!file.disabled&&q('dialog').open&&!busy&&revision===openedAtRevision&&projects[index]===p&&file.isConnected&&!p.paused&&!p.question
        const reject=reason=>{
          if(current())feedback.textContent='Invalid pilot receipt. '+reason+' Progress unchanged.'
        }
        if(!current())return
        // Only the latest selection may record evidence or display an error.
        const request={feedback}
        pendingReceipt=request
        feedback.textContent='Checking receipt…'
        let r
        try{
          if(selected.size>2048)return reject('Choose a JSON file of 2 KB or less.')
          r=JSON.parse(await selected.text())
          if(pendingReceipt!==request)return
        }catch{
          if(pendingReceipt===request)reject('Could not read JSON.')
          return
        }finally{
          if(pendingReceipt===request)pendingReceipt=undefined
        }
        if(!current())return
        if(r?.type!=='cline-local-v1'||typeof r.input!=='string'||!/^[A-F0-9]{20}$/.test(r.input))
          return reject('Check the receipt type and input format.')
        if(r.echo!==r.input||r.reverse!==[...r.input].reverse().join(''))
          return reject('The echo or reversal does not match.')
        // Older v1 receipts omit the flag. Only a boolean true proves a resume.
        if(Object.hasOwn(r,'resumed')&&typeof r.resumed!=='boolean')
          return reject('Check the restart flag.')
        if(typeof r.at!=='string'||!Number.isFinite(Date.parse(r.at))||new Date(r.at).toISOString()!==r.at)
          return reject('Check the receipt timestamp.')
        if(resumeOnly&&r.resumed!==true){
          feedback.textContent='Restart recovery requires a resumed receipt. Progress unchanged.'
          return
        }
        const verified=[]
        if(!p.proof[echo]){
          p.proof[echo]='Local receipt · '+r.at
          verified.push(p.steps[echo])
        }
        if(r.resumed===true&&!p.proof[restart]){
          p.proof[restart]='Resumed from echo checkpoint · '+r.at
          verified.push(p.steps[restart])
        }
        if(verified.length)await save(verified.join(' + ')+' · Receipt dated '+r.at)
      }
    }
    function orderedProjects(){
      const rank=x=>x.question?0:x.paused?3:x.priority?1:2
      // Filter after capturing the storage index so edits stay on the right project.
      return projects.map((x,i)=>({x,i})).filter(({x})=>isReadableProject(x)).sort((a,b)=>rank(a.x)-rank(b.x))
    }
    function offerUpdateCheck(parent){
      if(!revision)return
      const state=freshness??={pending:false,message:''}
      const panel=add(parent,'div','')
      const button=add(panel,'button','Check for updates')
      const reload=add(panel,'button','Reload latest board')
      const feedback=add(panel,'small','')
      feedback.setAttribute('role','status')
      state.paint=()=>{
        button.disabled=reload.disabled=!!state.pending
        reload.hidden=!state.stale
        feedback.textContent=state.pending||state.message
      }
      state.paint()
      button.onclick=()=>read(false)
      reload.onclick=()=>read(true)
      const draftWarning='Your drafts are still here. Saving is disabled. Choose Close to review and copy drafts before reloading.'
      async function read(full){
        if(busy||state.pending||state!==freshness||!dialog.open||!button.isConnected||discard.open)return
        if(full&&!state.stale)return
        if(full&&hasDrafts()){
          state.message=draftWarning
          state.paint()
          return
        }
        state.pending=full?'Reloading board…':'Checking for updates…'
        state.paint()
        try{
          const {data,error}=await table().select(full?'projects,revision':'revision').eq('owner_id',owner_id).maybeSingle()
          if(state!==freshness||!dialog.open)return
          if(error)throw error
          if(full){
            // Navigation and typing stay available during the read. Never
            // transfer a draft by name or index across board revisions.
            if(hasDrafts()||discard.open){
              state.message=draftWarning
              return
            }
            if(typeof data?.revision!=='string'||!data.revision.trim()
              ||!Array.isArray(data.projects)||!data.projects.some(isReadableProject))throw Error()
            projects=data.projects
            revision=data.revision
            freshness=undefined
            render(true)
            q('nav').scrollTop=q('article').scrollTop=0
            freshness.message='Latest board loaded.'
            freshness.paint()
            return
          }
          state.stale=data?.revision!==revision
          if(state.stale)cancelReceipt()
          for(const [control,blocked] of writeControls)control.disabled=blocked||state.stale
          state.message=!state.stale
            ?'Board was current when checked.'
            :'Board changed or is unavailable. Saving is disabled. Reload to see the latest queue.'
        }catch{
          if(full)state.message='Could not reload the board. Saving is disabled. Try again.'
          else if(!state.stale)state.message='Could not check for updates. Try again. Your drafts are still here.'
        }finally{
          state.pending=false
          if(state===freshness)state.paint()
        }
      }
    }
    function render(opening=false){
      pendingReceipt=undefined
      writeControls.clear()
      const order=Array.isArray(projects)?orderedProjects():[]
      if(!order.length){
        notice('Board needs review')
        add(q('article'),'p','No readable projects. The saved board is unchanged.')
        return
      }
      const unavailable=projects.length-order.length
      // Follow the queue on open, but keep the user's selection after an edit.
      if(opening)index=order[0].i
      const nav=q('nav'),a=q('article'),p=projects[index]
      nav.replaceChildren()
      a.replaceChildren()
      q('header span').textContent=projects.length+' projects · '+order.filter(({x})=>x.question).length+' questions'
        +(unavailable?' · '+unavailable+' unavailable':'')
      // The runner and receipt importer require unique names, even among hidden records.
      nameForm(nav,projects,'New project',name=>projects.some(x=>x?.name===name)
        ?'This project name is already in use. Choose another name.':'',name=>{
        projects.push({name,steps:[],history:[],proof:{}})
        index=projects.length-1
        save('Project added')
      })
      // Match the stored positions used in recovery, even after sorting.
      const counts=new Map()
      for(const {x} of order)counts.set(x.name,(counts.get(x.name)??0)+1)
      const projectLabel=(x,i)=>counts.get(x.name)>1?'Project '+(i+1)+' · '+x.name:x.name
      order.forEach(({x,i})=>{
        const b=add(nav,'button',projectLabel(x,i))
        b.setAttribute('aria-current',String(index===i))
        add(b,'small',status(x))
        b.onclick=()=>{index=i;render();a.scrollTop=0}
      })
      add(a,'small','Private cloud board · Refresh by reopening. Keep secrets and client data out. Twilio selected · Delivery unverified.')
      add(a,'h2',projectLabel(p,index))
      add(a,'strong',status(p))
      offerUpdateCheck(a)
      if(unavailable)add(a,'aside','Some projects have invalid saved data. They are hidden and will be preserved when you save.')
      // Bind checks and imports to unique names even after a board reorder.
      const positions=new Map()
      p.steps.forEach((step,i)=>positions.set(step,positions.has(step)?-1:i))
      const uniqueStep=label=>positions.get(label)??-1
      const uniqueProject=projects.filter(x=>x?.name===p.name).length===1
      // Resolve the saved job against this board. Never infer a retry target
      // from question text, a stale position or a duplicate project.
      let retry=-1
      if(p.run){
        const step=p.run.step
        const known=uniqueProject&&projectJobs.some(([name,label])=>name===p.name&&label===step)
        const i=known?uniqueStep(step):-1
        add(a,'small','Last check · '+p.run.status+(i>=0?' · '+step:'')+' · '+p.run.at)
        if(i>=0&&['failed','timeout','incomplete'].includes(p.run.status)){
          retry=i
          if(hasEvidence(p,i))add(a,'aside','Saved evidence prevents an automatic retry of milestone '+(i+1)+'. Reopen it if you want the check to run again.')
        }
      }
      if(p.steps.length){
        const bar=add(a,'progress','')
        bar.max=p.steps.length
        bar.value=completed(p)
      }
      // The active queue and the preview of lifting the last hold use the
      // same job order. With both holds, neither action can release a job.
      const active=!p.paused&&!p.question
      const resuming=p.paused&&!p.question
      let repair=-1
      const eligible=[]
      if(!p.paused||!p.question){
        const released=active?p:{...p,paused:false,question:''}
        for(const [name,step] of projectJobs){
          if(name!==p.name)continue
          const i=p.steps.indexOf(step)
          if(i<0||hasEvidence(p,i)||checkHold(projects,released,step))continue
          if(invalidEvidence(p,i)){
            repair=i
            break
          }
          eligible.push('Milestone '+(i+1)+' · '+step)
        }
      }
      function showSchedule(parent,action){
        let heading=eligible.length?'Automatic checks in execution order':'Automatic checks blocked'
        if(action)heading='If you '+action+','+(eligible.length
          ?' these checks are eligible on the next cycle.':' no automatic checks are eligible.')
        const panel=add(parent,action?'div':'aside',heading)
        panel.className=action?'release':'schedule'
        for(const label of eligible)add(panel,'small',label)
        if(repair>=0)add(panel,'strong','Invalid evidence will stop automatic checks at milestone '+(repair+1)+'.')
      }
      const controls=add(a,'section','')
      const toggle=writeButton(controls,p.paused?'Resume':'Pause',()=>{
        p.paused=!p.paused
        save(p.paused?'Paused':'Resumed')
      })
      if(resuming&&repair>=0){
        writeControl(toggle,true)
        add(a,'aside','Review and clear invalid evidence at milestone '+(repair+1)+' before resuming.')
      }
      writeButton(controls,p.priority?'Normal priority':'Prioritize',()=>{
        p.priority=!p.priority
        save(p.priority?'Prioritized':'Returned to normal priority')
      })
      if(resuming&&repair<0)showSchedule(a,'resume')
      if(p.paused&&p.question)add(a,'small','Resuming leaves the question open. Automatic checks stay on hold.')
      if(p.next)add(a,'aside','Next · '+p.next)
      if(active&&(eligible.length||repair>=0))showSchedule(a)
      // Prioritize the runner's first blocker over unrelated unfinished work.
      let firstOpen=repair
      if(firstOpen<0&&p.question)firstOpen=retry
      if(firstOpen<0&&active)firstOpen=p.steps.findIndex((_,i)=>!hasEvidence(p,i))
      let jump
      if(firstOpen>=0){
        jump=add(a,'button','Go to milestone '+(firstOpen+1)+' · '+p.steps[firstOpen])
        jump.className='jump'
      }
      if(p.question){
        const question=p.question
        const box=add(a,'aside',question)
        if(repair>=0)add(box,'small','Review and clear invalid evidence at milestone '+(repair+1)+' before continuing. You can also answer and pause.')
        else if(p.paused)add(box,'small','Answering keeps this project paused.')
        else{
          showSchedule(box,'answer and continue')
          add(box,'small','Choose “Answer and pause” to keep automatic checks on hold.')
        }
        const decision=draftForm(box,p,decisions,'Record decision',(v,submitter)=>{
          // Save both changes together so a runner never sees an interim release.
          const hold=submitter?.value==='pause'
          if(hold)p.paused=true
          p.question=''
          save((hold?'Paused · ':'')+question+' — '+v)
        },p.paused?'Answer':'Answer and continue')
        if(!p.paused)writeButton(decision,'Answer and pause').value='pause'
        if(repair>=0){
          writeControl(decision.children[1],true)
          // Guard implicit submission before draftForm consumes the draft.
          const submit=decision.onsubmit
          decision.onsubmit=e=>e.submitter?.value==='pause'?submit(e):e.preventDefault()
        }
      }else draftForm(a,p,questions,'Open question',v=>{p.question=v;save('Asked · '+v)})
      add(a,'small','Switching projects keeps unsent names, questions, decisions, evidence and work notes. Reloading the board clears them.')
      add(a,'h3','Milestones')
      add(a,'small','Equal weight. Verify saves evidence. Reopen moves previous evidence to Activity.')
      const echo=uniqueStep('Check local echo and reversal')
      const restart=uniqueStep('Test restart recovery')
      const importAt=p.name==='Cline bridge'&&uniqueProject
        &&!p.paused&&!p.question&&echo>=0&&restart>=0
        &&!invalidEvidence(p,echo)&&!invalidEvidence(p,restart) ? (p.proof[echo]?restart:echo) : -1
      p.steps.forEach((step,i)=>{
        const invalid=invalidEvidence(p,i)
        const position='Milestone '+(i+1)+' · '+step
        const label=uniqueStep(step)<0?position:step
        const row=invalid?add(a,'aside','Invalid evidence · '+label):add(a,'section',(p.proof[i]?'✓ ':'')+label)
        if(i===firstOpen){
          row.tabIndex=-1
          jump.onclick=()=>{
            row.focus({preventScroll:true})
            row.scrollIntoView({block:'center'})
          }
        }
        const automatic=projectJobs.some(([name,label])=>name===p.name&&label===step)
        // Removing either kind of evidence can make the job eligible. Let
        // the user pause in the same write, before a runner can see the gap.
        function removalActions(previous){
          const canRun=automatic&&!checkHold(projects,p,step)
          const actions=canRun?add(row,'div',''):row
          function action(caption,pause){
            writeButton(actions,caption,()=>{
              if(projects[index]!==p)return
              if(invalid?!invalidEvidence(p,i):!hasEvidence(p,i))return
              delete p.proof[i]
              if(pause)p.paused=true
              const event=invalid?'Cleared invalid evidence':'Reopened'
              save(event+(pause?' and paused':'')+' · '+position+archiveMarker+previous)
            })
          }
          action(invalid?'Clear invalid evidence':'Reopen',false)
          if(canRun){
            row.className='reopen'
            action(invalid?'Clear and pause':'Reopen and pause',true)
          }
          return canRun
        }
        if(invalid){
          const previous=JSON.stringify(p.proof[i])
          const canRun=removalActions(previous)
          const review=add(row,'details','')
          add(review,'summary','Review saved value for milestone '+(i+1))
          add(review,'p',previous)
          add(row,'small','Clearing moves this value to Activity. It does not count as verification.')
          if(canRun)add(row,'small','Clearing can release this and later checks. Clear and pause holds all automatic checks for this project until you resume.')
          return
        }
        // An imported receipt can replace a manual field while it has a draft.
        const pending=evidenceDrafts.get(p)?.get(i)
        if(pending&&(p.proof[i]||i===importAt)){
          const copy=add(a,'details','')
          add(copy,'summary','Copy unsent evidence before reloading')
          add(copy,'p',pending)
        }
        if(p.proof[i]){
          if(removalActions(p.proof[i])){
            add(a,'small','Reopen makes this check eligible again. Reopen and pause holds all automatic checks for this project until you resume.')
          }
          showProof(a,p.proof[i],i)
        }else if(i===importAt){
          receiptInput(a,p,echo,restart)
        }else{
          if(automatic){
            const hold=checkHold(projects,p,step)
            add(a,'small',hold?'Automatic check on hold · '+hold:'Eligible for automatic check')
          }else add(a,'small','No automatic check')
          const drafts=draftsFor(p)
          const entry=form(a,'Evidence for '+step,v=>{
            if(busy||!dialog.open||!entry.isConnected||projects[index]!==p||Object.hasOwn(p.proof,i))return
            drafts.delete(i)
            p.proof[i]=v
            save('Manually verified · '+position+' · '+v)
          },'Verify')
          const field=entry.children[0]
          field.setAttribute('aria-label','Evidence for '+label)
          field.value=drafts.get(i)??''
          field.oninput=()=>{
            if(field.value)drafts.set(i,field.value)
            else drafts.delete(i)
          }
        }
      })
      // Only the next position blocks an append. Keep the original JSON
      // value in Activity, separate from the new milestone and its draft.
      const slot=p.steps.length
      if(Object.hasOwn(p.proof,slot)){
        const review=add(a,'details','')
        add(review,'summary','Review unmatched evidence at position '+(slot+1))
        add(review,'p','No milestone owns this saved value. Move it to Activity before adding a milestone. Your draft will stay here.')
        const previous=JSON.stringify(p.proof[slot])
        add(review,'p',previous)
        writeButton(review,'Move unmatched evidence to Activity',()=>{
          if(projects[index]!==p)return
          if(p.steps.length!==slot||!Object.hasOwn(p.proof,slot))return
          delete p.proof[slot]
          save('Archived unmatched evidence · Position '+(slot+1)+archiveMarker+previous)
        })
      }
      nameForm(a,p,'New milestone',v=>{
        if(p.steps.includes(v))return 'This milestone name is already in use. Choose another name.'
        // Proof is indexed by position. Never attach an old value to a new step.
        if(Object.hasOwn(p.proof,p.steps.length))return 'Cannot add a milestone. Review unmatched evidence at position '+(p.steps.length+1)+' first.'
      },(v,pause)=>{
        p.steps.push(v)
        if(pause)p.paused=true
        save((pause?'Added and paused':'Added')+' · '+v)
      },v=>projectJobs.some(([name,step])=>name===p.name&&step===v)
        &&!checkHold(projects,{...p,steps:[...p.steps,v]},v))
      add(a,'h3','Activity')
      draftForm(a,p,notes,'Work note',v=>save(v))
      p.history.forEach(v=>showActivity(a,v))
    }
  }
}
customElements.define('mio-project-desk',ProjectDesk)
