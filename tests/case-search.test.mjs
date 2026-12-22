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
