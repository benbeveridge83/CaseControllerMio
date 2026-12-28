// Validate fields used by the dashboard and runner without normalizing stored records.
export function isReadableProject(p){
  const strings=v=>Array.isArray(v)&&v.every(s=>typeof s==='string')
  return typeof p?.name==='string'&&p.name.trim()&&strings(p.steps)&&strings(p.history)
    &&p.proof&&typeof p.proof==='object'&&!Array.isArray(p.proof)
    &&[p.paused,p.priority].every(v=>v===undefined||typeof v==='boolean')
    &&[p.question,p.next].every(v=>v==null||typeof v==='string')
    &&(p.run==null||(typeof p.run.status==='string'&&typeof p.run.at==='string'))
}

// Each allowed job is bound to one specific milestone. No board text becomes code.
export const projectJobs=Object.freeze([
 ['Mio project dashboard','Check decisions, revisions and receipts','scripts/projectBoard.test.cjs'],
 ['Mio project dashboard','Check project scheduling and recovery','scripts/projectRunner.test.mjs'],
 ['Private SMS alerts','Check preset messages with a simulated provider','scripts/projectSms.test.mjs'],
 ['Mio project dashboard','Check dashboard syntax','src/aiProjects.js']
].map(job=>Object.freeze(job)))

// A hidden duplicate still makes the target ambiguous. Never pick the first match.
export function checkHold(projects,p,step){
  if(projects.filter(x=>x?.name===p.name).length!==1)return 'Duplicate project'
  if(p.steps.indexOf(step)!==p.steps.lastIndexOf(step))return 'Duplicate milestone'
  if(p.paused)return 'Paused'
  if(p.question)return 'Decision needed'
  // The runner raises a question at the first invalid job and stops this
  // project. Follow job order, which can differ from the displayed order.
  for(const [name,label] of projectJobs){
    if(name!==p.name)continue
    if(label===step)break
    const i=p.steps.indexOf(label)
    if(i<0||i!==p.steps.lastIndexOf(label)||!Object.hasOwn(p.proof,i))continue
    if(typeof p.proof[i]!=='string'||!p.proof[i].trim())return 'Invalid evidence for '+label
  }
  return ''
}
