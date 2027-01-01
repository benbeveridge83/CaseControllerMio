import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {isReadableProject,projectJobs,checkHold} from '../src/projectRecord.mjs'

// Resolve both the allowlisted files and their relative fixtures from this checkout.
const checkout=fileURLToPath(new URL('../',import.meta.url))
// Only these fixed explanations may reach the board. Never copy child output.
const failureReasons=new Map([
 ['tests-failed','One or more tests failed'],
 ['tests-cancelled','Tests were canceled'],
 ['failed-cancelled','Tests failed and others were canceled'],
 ['file-failed','Test process failed without a file summary'],
 ['process-failed','Test process reported a failure outside the test results']
])
const incompleteReasons=new Map([
 ['skipped','Skipped tests or suites'],
 ['todo','TODO tests or suites'],
 ['skipped-todo','Skipped and TODO tests or suites'],
 ['no-file-summary','No file summary. Check for an empty file or an early exit'],
 ['empty','No tests reported in the file'],
 ['incomplete','Could not verify a complete test run']
])
function testFile(file){
 const syntax=file.endsWith('.js')
 const args=syntax?['--check',file]:['--test','--test-reporter=./scripts/projectTestReporter.mjs',file]
 const r=spawnSync(process.execPath,args,{cwd:checkout,timeout:20000,maxBuffer:256000,
   env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP},
   encoding:'utf8'})
 if(r.error?.code==='ETIMEDOUT')return 'timeout'
 if(r.error)return 'failed'
 // A nonzero exit can explain a failure, never turn it into a pass.
 if(!syntax&&failureReasons.has(r.stdout))return r.stdout
 if(r.status!==0)return 'failed'
 if(syntax)return 'passed'
 // A successful process exit alone allows skipped and TODO tests.
 return r.stdout==='passed'||incompleteReasons.has(r.stdout)?r.stdout:'incomplete'
}

export function run(board,execute=testFile,now=Date.now()){
 const projects=structuredClone(board)
 const changes=[]
 const candidates=projectJobs.flatMap(([name,step,file])=>{
   const p=projects.find(x=>x?.name===name)
   if(!isReadableProject(p))return []
   const i=p.steps.indexOf(step)
   if(i<0||checkHold(projects,p,step))return []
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
     p.run={at,status:'blocked',step}
     p.history.unshift(at+' · '+step+' · blocked · invalid evidence')
     changes.push({name:p.name,step,status:'blocked'})
     continue
   }
   let status=execute(file)
   remaining--
   const retried=status==='timeout'&&remaining>0
   if(retried){status=execute(file);remaining--}
   const failure=failureReasons.get(status)
   const detail=failure||incompleteReasons.get(status)
   if(failure)status='failed'
   else if(detail)status='incomplete'
   if(status==='passed')p.proof[i]=file+' passed · '+at
   else {
     let reason='failed'
     if(status==='timeout')reason=retried?'timed out twice':'timed out'
     if(detail)reason=(failure?'failed. ':'is incomplete. ')+detail
     p.question=step+' '+reason+'. Review '+file+' before retrying.'
   }
   p.run={at,status,step}
   p.history.unshift(at+' · '+step+' · '+(retried?'timeout · retry ':'')+status+(detail?' · '+detail:''))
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
