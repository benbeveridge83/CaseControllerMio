// Emit only a verdict. Never interpret test names, output or diagnostics as proof.
export default async function* projectTestReporter(events){
 let skipped=false,todo=false
 let fileSummary,summary
 for await(const {type,data} of events){
   // A skipped suite can leave the summary's skipped test count at zero.
   if(type==='test:pass'||type==='test:fail'){
     skipped ||= Object.hasOwn(data,'skip')
     todo ||= Object.hasOwn(data,'todo')
   }
   if(type==='test:summary'){
     if(data.file)fileSummary=data
     else summary=data
   }
 }
 // Each invocation runs one file. Node can count a clean process exit as
 // one passing test even when no tests ran. Require both summaries to agree.
 const counts=summary?.counts
 // Node can report a failed file as a failed test even when no test ran.
 // Classify actual test failures from the file, before skip/TODO feedback.
 if(summary?.success===false||fileSummary?.success===false){
   const file=fileSummary?.counts
   if(!fileSummary)yield 'file-failed'
   else if(file?.failed>0)yield file.cancelled>0?'failed-cancelled':'tests-failed'
   else if(file?.cancelled>0)yield 'tests-cancelled'
   else yield 'process-failed'
 }else if(skipped||counts?.skipped>0)yield todo||counts?.todo>0?'skipped-todo':'skipped'
 else if(todo||counts?.todo>0)yield 'todo'
 else if(!fileSummary)yield 'no-file-summary'
 else if(fileSummary.counts?.tests===0)yield 'empty'
 else if(fileSummary?.success===true&&fileSummary.counts?.passed===counts?.tests
    &&fileSummary.counts?.tests===counts?.tests
    &&summary?.success===true&&counts?.tests>0&&counts.passed===counts.tests
    &&counts.failed===0&&counts.cancelled===0&&counts.skipped===0&&counts.todo===0){
   yield 'passed'
 }else yield 'incomplete'
}
