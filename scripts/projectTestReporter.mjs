// Emit only a verdict. Never interpret test names, output or diagnostics as proof.
export default async function* projectTestReporter(events){
 let omitted=false
 let summary
 for await(const {type,data} of events){
   // A skipped suite can leave the summary's skipped test count at zero.
   if(type==='test:pass'||type==='test:fail'){
     if(Object.hasOwn(data,'skip')||Object.hasOwn(data,'todo'))omitted=true
   }
   if(type==='test:summary'&&!data.file)summary=data
 }
 const counts=summary?.counts
 if(!omitted&&summary?.success===true&&counts?.tests>0&&counts.passed===counts.tests
    &&counts.failed===0&&counts.cancelled===0&&counts.skipped===0&&counts.todo===0){
   yield 'passed'
 }else yield 'incomplete'
}
