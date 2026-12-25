import test from 'node:test'
import assert from 'node:assert/strict'
import {compileBoolean,searchArgs,EMPTY_FILTERS} from '../lib/paralegal/caseSearch.js'
test('explicit Boolean precedence, phrase, negation, prefix and grouping',()=>{
  assert.equal(compileBoolean('custody OR support AND NOT adoption'),"('custody' | ('support' & (!'adoption')))")
  assert.equal(compileBoolean('"child support" AND (gift OR inherit*)'),"(('child' <-> 'support') & (('gift' | 'inherit':*)))")
  assert.equal(compileBoolean('123 S.W.3d 456'),"(('123' & 'S.W.3d') & '456')")
})
test('reject malformed operators and grouping',()=>{
  for(const query of ['a AND','a OR OR b','(a','a)','""','a / b']) assert.throws(()=>compileBoolean(query))
})
test('refinements are separate intersected server-side expressions, filters and pagination survive',()=>{
  const filters={...EMPTY_FILTERS,courts:['Supreme Court of Texas'],topics:['family'],fromYear:'2000',toYear:'2025',sort:'newest'}
  const args=searchArgs(['custody OR possession','NOT criminal'],filters,2)
  assert.deepEqual(args.p_queries,["('custody' | 'possession')","(!'criminal')"])
  assert.equal(args.p_offset,40);assert.deepEqual(args.p_topics,['family']);assert.equal(args.p_from_year,2000);assert.equal(args.p_sort,'newest')
  assert.throws(()=>searchArgs([],{...filters,fromYear:'2026'}))
})
test('creates a downloadable multi-page case PDF from local opinion text',async()=>{
  const {createCaseOpinionPdf}=await import('../src/paralegal/caseOpinionPdf.js')
  const {PDFDocument}=await import('pdf-lib')
  const bytes=await createCaseOpinionPdf({title:'Example case',court:'Texas Court of Appeals',citation:'123 S.W.3d 456',decided_on:'2024-01-01',source_url:'https://www.courtlistener.com/opinion/1/',body:('The court considered the circumstances. '.repeat(300))+'\nQuoted “passage”.'})
  const pdf=await PDFDocument.load(bytes)
  assert.ok(pdf.getPageCount()>1)
})
test('legal authority source and collection filters preserve mixed document searches',async()=>{
  const {legalSearchArgs,SOURCE_TYPES}=await import('../lib/paralegal/caseSearch.js')
  const filters={...EMPTY_FILTERS,sources:['case','statute','rule'],collections:['Texas Family Code','Texas Rules of Civil Procedure']}
  const args=legalSearchArgs(['§ 153.002','best interest'],filters,1)
  assert.deepEqual(args.p_sources,['case','statute','rule'])
  assert.deepEqual(args.p_collections,filters.collections)
  assert.equal(args.p_queries[0],"'153.002'")
  assert.equal(args.p_offset,20)
  assert.throws(()=>legalSearchArgs([],{...filters,sources:[]}))
  assert.throws(()=>legalSearchArgs([],{...filters,sources:['not-real']}))
  assert.ok(SOURCE_TYPES.some(([id])=>id==='constitution'))
})
test('native document URLs round-trip case and statute IDs and search highlights',async()=>{
  const {legalDocumentHref,readLegalDocumentHash,compactLegalExcerpt}=await import('../lib/paralegal/caseSearch.js')
  for(const row of [{id:'cl-123',source_type:'case'},{id:'TX:FA:153.002',source_type:'statute'}]){
    const hash=legalDocumentHref(row,['"child support"','custody OR possession'])
    assert.ok(hash.startsWith('#case_search?'))
    assert.deepEqual(readLegalDocumentHash(hash),{row,queries:[compileBoolean('"child support"'),compileBoolean('custody OR possession')],expressions:['"child support"','custody OR possession']})
  }
  assert.equal(readLegalDocumentHash('#case_search'),null)
  assert.equal(readLegalDocumentHash('#case_search?document=1&source=bogus'),null)
  assert.equal(compactLegalExcerpt('lots  \n of \t whitespace [[child support]]'),'lots of whitespace [[child support]]')
})
test('private uploaded PDF search is opt-in and preserves selected document IDs',async()=>{
 const {legalSearchArgs,legalDocumentHref,readLegalDocumentHash}=await import('../lib/paralegal/caseSearch.js')
 assert.ok(!EMPTY_FILTERS.sources.includes('private'))
 const id='12345678-0000-4000-8000-000000000001'
 const args=legalSearchArgs(['requested relief'],{...EMPTY_FILTERS,sources:['private'],collections:['private:'+id]})
 assert.deepEqual(args.p_sources,['private'])
 assert.deepEqual(args.p_collections,['private:'+id])
 assert.equal(readLegalDocumentHash(legalDocumentHref({id,source_type:'private'},['relief'])).row.source_type,'private')
})
test('most cited sorting and family tags pass through to unified search; unknown counts are not zero',async()=>{
 const {legalSearchArgs,caseTagName,citationCountLabel}=await import('../lib/paralegal/caseSearch.js')
 const a=legalSearchArgs(['custody'],{...EMPTY_FILTERS,sources:['case'],collections:['tag:modification'],sort:'most_cited'})
 assert.equal(a.p_sort,'most_cited')
 assert.deepEqual(a.p_collections,['tag:modification'])
 assert.equal(caseTagName('original_sapcr'),'Original SAPCR')
 assert.equal(citationCountLabel(null),'Citation count unavailable')
 assert.equal(citationCountLabel(0),'Cited by 0 opinions')
})
test('family issue, enforced-order and marital history facets share both search modes', async()=>{
 const {legalSearchArgs,familyFacetNames}=await import('../lib/paralegal/caseSearch.js')
 const collections=['tag:enforcement','issue:property_enforcement','order:divorce_decree','history:formerly_married']
 const args=legalSearchArgs([], {...EMPTY_FILTERS,collections})
 assert.deepEqual(args.p_sources,['case'])
 assert.deepEqual(args.p_collections,collections)
 assert.deepEqual(familyFacetNames({case_tags:['enforcement'],family_facets:{issue:['property_enforcement','reimbursement'],order:['divorce_decree'],history:['formerly_married']}}),['Enforcement','Property enforcement','Reimbursement claims','Divorce decree','Prior marriage indicated'])
})

test('proceeding types narrow both modes and combine with family case filters',async()=>{
 const {legalSearchArgs,proceedingName,isCaseFacet}=await import('../lib/paralegal/caseSearch.js')
 const collections=['tag:modification','proceeding:mandamus','proceeding:direct_appeal']
 const args=legalSearchArgs([],{...EMPTY_FILTERS,collections})
 assert.deepEqual(args.p_sources,['case']); assert.deepEqual(args.p_collections,collections)
 assert.equal(proceedingName({proceeding_type:'mandamus'}),'Mandamus')
 assert.equal(proceedingName({}),''); assert.ok(isCaseFacet('proceeding:appeal'))
 assert.throws(()=>legalSearchArgs([],{...EMPTY_FILTERS,collections:['proceeding:invalid']}))
 assert.throws(()=>legalSearchArgs([],{...EMPTY_FILTERS,sources:['rule'],collections:['proceeding:mandamus']}))
})


test('original suit and challenged trial action are independent case facets',async()=>{
 const {legalSearchArgs,postureSummary,isCaseFacet}=await import('../lib/paralegal/caseSearch.js')
 const collections=['origin:divorce','action:enforcement','proceeding:mandamus']
 const args=legalSearchArgs([],{...EMPTY_FILTERS,collections})
 assert.deepEqual(args.p_sources,['case']);assert.deepEqual(args.p_collections,collections)
 assert.ok(isCaseFacet('origin:divorce'));assert.ok(isCaseFacet('action:enforcement'))
 assert.throws(()=>legalSearchArgs([],{...EMPTY_FILTERS,collections:['action:invalid']}))
 assert.throws(()=>legalSearchArgs([],{...EMPTY_FILTERS,sources:['rule'],collections:['origin:divorce']}))
 assert.match(postureSummary({family_posture:{family_candidate:true,origin_types:['divorce'],challenged_actions:['enforcement'],classification_status:'suggested'}}),/Divorce.*Enforcement.*automated suggestion/)
 assert.match(postureSummary({family_posture:{family_candidate:true,origin_types:[],challenged_actions:['modification'],classification_status:'needs_review'}}),/Not established/)
 assert.equal(postureSummary({family_posture:{family_candidate:false}}),'')
})

test('discovery disputes and notice of specific relief are distinct case-only categories',async()=>{
 const {legalSearchArgs,isCaseFacet,discoveryNoticeNames}=await import('../lib/paralegal/caseSearch.js')
 const collections=['discovery_dispute:interrogatory','relief_notice:deposition','origin:divorce']
 const args=legalSearchArgs([],{...EMPTY_FILTERS,collections})
 assert.deepEqual(args.p_sources,['case']); assert.deepEqual(args.p_collections,collections)
 assert.ok(isCaseFacet('discovery_dispute:interrogatory'));assert.ok(isCaseFacet('relief_notice:discovery'))
 assert.throws(()=>legalSearchArgs([],{...EMPTY_FILTERS,collections:['relief_notice:invalid']}))
 assert.throws(()=>legalSearchArgs([],{...EMPTY_FILTERS,sources:['rule'],collections:['discovery_dispute:any']}))
 assert.deepEqual(discoveryNoticeNames({discovery_notice:{discovery_status:'strong_signal',discovery_methods:['interrogatory'],notice_status:'review_signal',notice_sources:['petition_or_pleading','discovery'],notice_discovery_methods:['deposition']}}),['Discovery dispute: Interrogatory (candidate)','Notice of relief: Petition / other pleading, Discovery (any method) — Deposition (candidate)'])
 assert.deepEqual(discoveryNoticeNames({discovery_notice:{discovery_status:'no_signal',notice_status:'no_signal'}}),[])
})

test('property claim groups combine with original suit and other case facets',async()=>{
 const {legalSearchArgs,isCaseFacet,propertyClaimNames,PROPERTY_CLAIM_GROUPS}=await import('../lib/paralegal/caseSearch.js')
 const collections=['origin:divorce','property_claim:characterization:separate_property','property_claim:reimbursement:capital_improvements','property_claim:assets:real_estate']
 const args=legalSearchArgs([],{...EMPTY_FILTERS,collections})
 assert.deepEqual(args.p_sources,['case']);assert.deepEqual(args.p_collections,collections)
 assert.ok(isCaseFacet(collections[1]))
 assert.equal(PROPERTY_CLAIM_GROUPS.length,8)
 assert.throws(()=>legalSearchArgs([],{...EMPTY_FILTERS,collections:['property_claim:invalid']}))
 assert.throws(()=>legalSearchArgs([],{...EMPTY_FILTERS,sources:['rule'],collections:[collections[1]]}))
 assert.deepEqual(propertyClaimNames({property_claim_tags:['characterization:separate_property','reimbursement:capital_improvements']}),['Separate property (property candidate)','Capital improvements (property candidate)'])
})

test('Texas evidence and civil procedure rule tags are independent case-only filters',async()=>{
 const {legalSearchArgs,isCaseFacet,ruleTagNames,RULE_FAMILIES}=await import('../lib/paralegal/caseSearch.js')
 const collections=['origin:divorce','evidence_rule:803','evidence_rule:801','civil_rule:193.6','civil_rule:21a']
 const args=legalSearchArgs([],{...EMPTY_FILTERS,collections})
 assert.deepEqual(args.p_sources,['case']);assert.deepEqual(args.p_collections,collections)
 assert.ok(isCaseFacet('civil_rule:193.6'));assert.ok(isCaseFacet('evidence_rule:any'))
 assert.equal(RULE_FAMILIES.length,2)
 assert.throws(()=>legalSearchArgs([],{...EMPTY_FILTERS,collections:['evidence_rule:garbage']}))
 assert.throws(()=>legalSearchArgs([],{...EMPTY_FILTERS,sources:['rule'],collections:['civil_rule:21a']}))
 assert.deepEqual(ruleTagNames({rule_tags:[{family:'TRE',number:'803',status:'discussion_candidate',subsections:['(6)']},{family:'TRCP',number:'193.6',status:'citation_only',subsections:[]}]}),['TRE 803 (6) (discussion candidate)','TRCP 193.6 (citation only)'])
})

test('rule tag labels identify historical or unmatched references',async()=>{
 const {ruleTagNames}=await import('../lib/paralegal/caseSearch.js')
 assert.deepEqual(ruleTagNames({rule_tags:[{family:'TRCP',number:'166b',status:'discussion_candidate',referenceQuality:'historical_or_unmatched',subsections:[]}]}),['TRCP 166b (discussion candidate) (historical or unmatched rule)'])
})

test('exhibit ruling and exhibit type are independent case-only filters',async()=>{
 const {legalSearchArgs,isCaseFacet,EXHIBIT_TYPES,exhibitDisputeNames}=await import('../lib/paralegal/caseSearch.js')
 const collections=['origin:divorce','exhibit_issue:exclusion','exhibit_type:payroll','exhibit_type:banking']
 assert.deepEqual(legalSearchArgs([],{...EMPTY_FILTERS,collections}).p_collections,collections)
 assert.deepEqual(legalSearchArgs([],{...EMPTY_FILTERS,collections}).p_sources,['case'])
 assert.equal(EXHIBIT_TYPES.find(t=>t.tag==='payroll').parent,'document')
 assert.ok(isCaseFacet('exhibit_issue:any'));assert.ok(isCaseFacet('exhibit_type:photo'))
 assert.throws(()=>legalSearchArgs([],{...EMPTY_FILTERS,collections:['exhibit_type:nonexistent']}))
 assert.throws(()=>legalSearchArgs([],{...EMPTY_FILTERS,sources:['rule'],collections:['exhibit_type:photo']}))
 assert.deepEqual(exhibitDisputeNames({exhibit_disputes:{directions:['exclusion'],confidence:'strong_signal',types:[{tag:'payroll',label:'Pay stubs'}]}}),['Exhibit dispute: exclusion — Pay stubs (strong candidate)'])
})
