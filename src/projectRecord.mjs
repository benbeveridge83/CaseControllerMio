// Validate fields used by the dashboard and runner without normalizing stored records.
export function isReadableProject(p){
  const strings=v=>Array.isArray(v)&&v.every(s=>typeof s==='string')
  return typeof p?.name==='string'&&p.name.trim()&&strings(p.steps)&&strings(p.history)
    &&p.proof&&typeof p.proof==='object'&&!Array.isArray(p.proof)
    &&[p.paused,p.priority].every(v=>v===undefined||typeof v==='boolean')
    &&[p.question,p.next].every(v=>v==null||typeof v==='string')
    &&(p.run==null||(typeof p.run.status==='string'&&typeof p.run.at==='string'))
}
