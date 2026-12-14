import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeTexasOpinion } from '../lib/paralegal/texasOpinionImport.js'
import { answerTexasResearch } from '../lib/paralegal/texasOpinions.js'

const raw = {
  doc_type:'opinion', court:'tx-txctapp14', date:'2025-01-16', title:'Example Family Appeal',
  citation:'123 S.W.3d 456', extra:{cluster_id:'46', cl_opinion_id:'44', opinion_type:'020lead'},
  text:'Memorandum Opinion filed January 16, 2025. ' + 'The court considered the change in circumstances. '.repeat(10)
}

test('only identifiable, plausibly court-issued records enter the index', () => {
  assert.equal(normalizeTexasOpinion(raw).id,'cl-44')
  assert.equal(normalizeTexasOpinion(raw).source_url,'https://www.courtlistener.com/opinion/46/')
  assert.equal(normalizeTexasOpinion({...raw,text:'ACCEPTED 14-24-00000-CV ' + raw.text}),null)
  assert.equal(normalizeTexasOpinion({...raw,court:'tx-txctapp15',date:'2023-01-01'}),null)
  assert.equal(normalizeTexasOpinion({...raw,court:'tx-texapp'}),null)
  assert.equal(normalizeTexasOpinion({...raw,date:'2025-02-30'}),null)
})

test('research supplies numbered excerpts and returns source metadata with the draft', async () => {
  const requests = []
  const source = {id:'cl-44',title:raw.title,excerpt:'Changed circumstances.'}
  const result = await answerTexasResearch({
    question:'Draft a modification argument', keywords:'changed circumstances', draft:true,
    db:{rpc:async (name, args)=>{ requests.push({name,args}); return {data:[source]} }},
    modelRequest:async ({messages,system})=>{
      assert.match(system,/attorney-review argument/)
      assert.deepEqual(JSON.parse(messages[0].content).materials,[{...source,sourceNumber:1}])
      return {text:'Review the changed circumstances [1].'}
    }
  })
  assert.deepEqual(requests,[{name:'mio_search_texas_opinions',args:{keywords:'changed circumstances',loose:false}}])
  assert.equal(result.sources[0].id,'cl-44')
})

test('no-hit requests do not ask the model to make up authority', async () => {
  const result = await answerTexasResearch({
    question:'Help me draft a brief about mandamus',
    db:{rpc:async (_,args)=>{ assert.equal(args.keywords,'about mandamus'); return {data:[]} }},
    modelRequest:()=>assert.fail('Model should not be called without sources')
  })
  assert.deepEqual(result.sources,[])
})

test('configured OpenAI key powers Paralegal when Claude credentials are absent', async () => {
  const {requestParalegalModel} = await import('../lib/paralegal/claude.js')
  const messages = [{role:'user',content:'Summarize the authority.'}]
  const result = await requestParalegalModel({
    openaiKey:'test-key',system:'Use supplied passages.',messages,maxTokens:1600,
    fetchImpl:async (url, options) => {
      assert.equal(url,'https://api.openai.com/v1/responses')
      const input = JSON.parse(options.body)
      assert.equal(input.store,false)
      assert.deepEqual(input.input,messages)
      return {ok:true,json:async()=>({output:[{type:'message',content:[{type:'output_text',text:'Source-based answer.'}]}]})}
    }
  })
  assert.equal(result.provider,'openai')
  assert.equal(result.text,'Source-based answer.')
})

test('OpenAI retries a missing model using a model available to the project', async () => {
  const {requestParalegalModel} = await import('../lib/paralegal/claude.js')
  const calls = []
  const result = await requestParalegalModel({
    openaiKey:'test-key',openaiModel:'missing-model',system:'Use sources.',messages:[],maxTokens:1600,
    fetchImpl:async (url,{body}) => {
      if (url.endsWith('/models')) return {ok:true,json:async()=>({data:[{id:'gpt-5.4'}]})}
      const {model} = JSON.parse(body)
      calls.push(model)
      if (model === 'missing-model') return {ok:false,status:404}
      return {ok:true,status:200,json:async()=>({output_text:'Answer.'})}
    }
  })
  assert.deepEqual(calls,['missing-model','gpt-5.4'])
  assert.equal(result.text,'Answer.')
})

test('research still returns the retrieved opinions when generation is unavailable', async () => {
  const source = {id:'cl-44',title:raw.title,excerpt:'Changed circumstances.'}
  const result = await answerTexasResearch({
    question:'Explain modification', keywords:'changed circumstances',
    db:{rpc:async()=>({data:[source]})},
    modelRequest:async()=>{throw Object.assign(new Error('upstream failure'),{statusCode:503})}
  })
  assert.equal(result.generationUnavailable,true)
  assert.equal(result.sources[0].id,'cl-44')
})

test('clipboard can omit or include numbered sources, links, and excerpts', async () => {
  const {formatTexasResearchCopy} = await import('../src/paralegal/texas-research-result.js')
  const result = {text:'Draft argument [1].',sources:[{
    title:'Sample opinion',court:'Texas Supreme Court',decided_on:'2025-01-07',
    citation:'123 S.W.3d 456',source_url:'https://www.courtlistener.com/opinion/46/',excerpt:'A [[material]] change.'
  }]}
  assert.equal(formatTexasResearchCopy(result,false),'Draft argument [1].')
  assert.equal(formatTexasResearchCopy(result,true),[
    'Draft argument [1].','Source opinions to review',
    '[1] Sample opinion · Texas Supreme Court · 2025-01-07 · 123 S.W.3d 456\nhttps://www.courtlistener.com/opinion/46/\nExcerpt: A material change.'
  ].join('\n\n'))
  assert.equal(formatTexasResearchCopy({text:'No opinions.',sources:[]},true),'No opinions.')
})

test('Texas research mounts on the staff matter dashboard and receives the matter list in Paralegal', async () => {
  const {readFile} = await import('node:fs/promises')
  const {mountTexasResearch} = await import('../mio-texas-research-mount.js')
  const source = await readFile(new URL('../src/App.jsx',import.meta.url),'utf8')
  const transformed = mountTexasResearch(source)
  assert.match(transformed,/clientDashboardTab === 'research' && isFirmStaffMember\(\).*\n\s*<TexasResearchHistory/)
  assert.match(transformed,/<ParalegalPanel [^>]*matters=\{matters\}/)
  assert.throws(()=>mountTexasResearch(transformed),/unique anchor/)
})
