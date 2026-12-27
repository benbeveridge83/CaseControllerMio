import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'

// Each allowed job is bound to one specific milestone. No board text becomes code.
const jobs=[
 ['Mio project dashboard','Check decisions, revisions and receipts','scripts/projectBoard.test.cjs'],
 ['Mio project dashboard','Check project scheduling and recovery','scripts/projectRunner.test.mjs'],
 ['Private SMS alerts','Check preset messages with a simulated provider','scripts/projectSms.test.mjs'],
 ['Mio project dashboard','Check dashboard syntax','src/aiProjects.js']
]
// Resolve both the allowlisted files and their relative fixtures from this checkout.
const checkout=fileURLToPath(new URL('../',import.meta.url))
function testFile(file){
 const args=[file.endsWith('.js')?'--check':'--test',file]
 const r=spawnSync(process.execPath,args,{cwd:checkout,timeout:20000,maxBuffer:256000,
   env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP},
   encoding:'utf8'})
 if(r.error?.code==='ETIMEDOUT')return 'timeout'
 return r.status===0 && (args[0]==='--check'||/pass [1-9]/.test(r.stdout))?'passed':'failed'
}

export function run(board,execute=testFile,now=Date.now()){
 const projects=structuredClone(board)
 const changes=[]
 const candidates=jobs.flatMap(([name,step,file])=>{
   const matches=projects.filter(p=>p?.name===name)
   if(matches.length!==1)return []
   const p=matches[0]
   if(!Array.isArray(p.steps)||!Array.isArray(p.history)||
      !p.proof||typeof p.proof!=='object'||Array.isArray(p.proof))return []
   const i=p.steps.indexOf(step)
   if(i<0||p.steps.lastIndexOf(step)!==i||p.paused||p.question)return []
   if(typeof p.proof[i]==='string'&&p.proof[i].trim())return []
   return [{p,i,file,step}]
 }).sort((a,b)=>Number(!!b.p.priority)-Number(!!a.p.priority))
 let remaining=5
 for(const {p,i,file,step} of candidates){
   if(!remaining||p.question)continue
   const at=new Date(now).toISOString()
   // A stored value needs explicit review before a check can replace it.
   if(Object.hasOwn(p.proof,i)){
     p.question=step+' has invalid evidence. Clear it in Milestones and record a decision before retrying.'
     p.run={at,status:'blocked'}
     p.history.unshift(at+' · '+step+' · blocked · invalid evidence')
     changes.push({name:p.name,step,status:'blocked'})
     continue
   }
   let status=execute(file)
   remaining--
   const retried=status==='timeout'&&remaining>0
   if(retried){status=execute(file);remaining--}
   if(status==='passed')p.proof[i]=file+' passed · '+at
   else {
     const reason=status==='timeout'?(retried?'timed out twice':'timed out'):'failed'
     p.question=step+' '+reason+'. Review '+file+' before retrying.'
   }
   p.run={at,status}
   p.history.unshift(at+' · '+step+' · '+(retried?'timeout · retry ':'')+status)
   changes.push({name:p.name,step,status})
 }
 return {projects,changes}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const input=JSON.parse(readFileSync(0,'utf8'))
 const result=run(input.projects)
 console.log(JSON.stringify({revision:input.revision,...result}))
 if(result.changes.some(c=>c.status!=='passed'))process.exitCode=1
}
