// Convert a bounded, explicit Boolean grammar into PostgreSQL tsquery syntax.
// No SQL is generated. All expressions are passed as RPC parameters.
export function compileBoolean(input) {
  if (typeof input !== 'string' || input.length > 600) throw new Error('Enter up to 600 characters per search.')
  const tokens = []
  const scanner = /[\s.,;:§\-]+|"([^"]*)"|([()]|[&|!])|([\p{L}\p{N}]+(?:[.'’][\p{L}\p{N}]+)*\*?)/guy
  let pos = 0
  while (pos < input.length) {
    scanner.lastIndex = pos
    const m = scanner.exec(input)
    if (!m) throw new Error('Unsupported character near "' + input.slice(pos,pos+15) + '". Use words, quotes, parentheses, AND, OR, NOT or a trailing *.')
    pos = scanner.lastIndex
    if (/^[\s.,;:§\-]+$/.test(m[0])) continue
    if (m[1] !== undefined) {
      const words = m[1].match(/[\p{L}\p{N}]+(?:[.][\p{L}\p{N}]+)*/gu) || []
      if (!words.length) throw new Error('Empty quoted phrase.')
      tokens.push({term:'(' + words.map(w=>"'"+w+"'").join(' <-> ') + ')'})
    } else {
      const raw = m[2] || m[3]
      const op = ({'&':'AND','|':'OR','!':'NOT'})[raw] || raw.toUpperCase()
      if (['AND','OR','NOT','(',')'].includes(op)) tokens.push(op)
      else {
        const prefix = raw.endsWith('*')
        tokens.push({term:raw.replace(/\*$/,'').split(/['’]/).map(w=>"'"+w+"'").join(' <-> ') + (prefix?':*':'')})
      }
    }
  }
  if (!tokens.length) throw new Error('Enter a search expression.')
  if (tokens.length > 100) throw new Error('Too many search terms.')
  let i = 0
  function atom() {
    const t = tokens[i++]
    if (t === 'NOT') return '(!' + atom() + ')'
    if (t === '(') {
      const expr = or()
      if (tokens[i++] !== ')') throw new Error('Missing closing parenthesis.')
      return '(' + expr + ')'
    }
    if (t?.term) return t.term
    throw new Error('Expected a search word, phrase, or group.')
  }
  function and() {
    let expr = atom()
    while (i < tokens.length && !['OR',')'].includes(tokens[i])) {
      if (tokens[i] === 'AND') i++
      expr = '(' + expr + ' & ' + atom() + ')'
    }
    return expr
  }
  function or() {
    let expr = and()
    while (tokens[i] === 'OR') { i++; expr = '(' + expr + ' | ' + and() + ')' }
    return expr
  }
  const expr = or()
  if (i !== tokens.length) throw new Error('Unexpected closing parenthesis.')
  return expr
}

export const TOPICS = [
  ['family','Family law'], ['criminal','Criminal law'], ['injury','Personal injury / torts'],
  ['contract','Contracts / business'], ['property','Real property'], ['probate','Probate / estates'],
  ['employment','Employment'], ['procedure','Civil procedure / appeals']
]
export const CASE_TAGS = [
 ['divorce','Divorce'],['original_sapcr','Original SAPCR'],['modification','Modification'],['enforcement','Enforcement'],
 ['protective_order','Protective order'],['dfps','DFPS / CPS'],['habeas_child_possession','Habeas corpus — child possession'],
 ['habeas_enforcement','Habeas corpus — enforcement / contempt']
]
export const FAMILY_ISSUE_GROUPS = [
 ['Support', [['support','Any support issue'],['child_support','Child support'],['medical_support','Medical support'],['dental_support','Dental support'],['insurance','Providing insurance']]],
 ['Possession & conservatorship', [['possession_access','Possession and access'],['conservatorship','Conservatorship / rights and duties'],['educational_rights','Educational decisions'],['medical_rights','Medical decisions'],['geographic_restriction','Geographic restriction']]],
 ['Enforcement issues', [['child_support_enforcement','Child support enforcement'],['possession_enforcement','Possession and access enforcement'],['property_enforcement','Property enforcement']]],
 ['Property issues', [['separate_property','Separate property'],['reimbursement','Reimbursement claims']]]
]
export const ENFORCED_ORDER_TAGS = [['divorce_decree','Divorce decree'],['modification_order','Modification order'],['original_sapcr_order','Original SAPCR order']]
export const MARITAL_HISTORY_TAGS = [['formerly_married','Prior marriage indicated'],['never_married','Never married (stated)']]
export const PROCEEDING_TYPES = [["appeal","Appeal"],["interlocutory_appeal","Interlocutory appeal"],["restricted_appeal","Restricted appeal"],["direct_appeal","Direct appeal to high court"],["mandamus","Mandamus"],["habeas_corpus","Writ of habeas corpus"],["petition_for_review","Petition for review"],["discretionary_review","Petition for discretionary review"],["writ_of_error","Writ of error"],["certified_question","Certified question"],["prohibition","Writ of prohibition"],["quo_warranto","Quo warranto"],["injunction","Original injunction proceeding"],["other_original_proceeding","Other original proceeding — review"],["mixed_proceedings","Mixed proceeding indicators — review"],["needs_review","Unclassified — needs review"]]
export const isProceedingFacet = value => /^proceeding:/.test(value)
export const proceedingName = row => !row.proceeding_type ? '' : (PROCEEDING_TYPES.find(([id])=>id===row.proceeding_type)?.[1] || row.proceeding_type)
export const ORIGIN_TYPES = [["divorce","Divorce"],["original_sapcr","Original SAPCR"],["dfps","DFPS / CPS"],["adoption","Adoption"],["protective_order","Protective order"],["parentage","Parentage"],["unknown","Original suit not established"]]
export const TRIAL_ACTION_TYPES = [["divorce","Original divorce"],["original_sapcr","Original SAPCR"],["modification","Modification"],["enforcement","Enforcement / contempt"],["clarification","Clarification"],["post_divorce_property_division","Post-divorce property division"],["termination","Termination of parental rights"],["protective_order","Protective order"],["adoption","Adoption"],["parentage","Parentage"],["unknown","Action not established"]]
export function postureSummary(row) {
 const p=row.family_posture;if(!p?.family_candidate)return ''
 const labels=(list,types)=>list?.length?list.map(x=>types.find(([id])=>id===x)?.[1]||x).join(' / '):'Not established'
 return 'Original suit: '+labels(p.origin_types,ORIGIN_TYPES)+' · Challenged action: '+labels(p.challenged_actions,TRIAL_ACTION_TYPES)+' ('+(p.classification_status==='verified'?'verified':p.classification_status==='ambiguous'?'ambiguous; review needed':'automated suggestion; verify')+')'
}
export const DISCOVERY_METHODS = [['deposition','Deposition'],['interrogatory','Interrogatory'],['request_for_production','Request for production'],['request_for_admissions','Request for admissions'],['disclosure','Disclosure']]
export const DISCOVERY_DISPUTE_TAGS = [['any','Any discovery request or response dispute'],...DISCOVERY_METHODS]
export const RELIEF_NOTICE_TAGS = [['any','Any challenge to notice of requested relief'],['petition_or_pleading','Petition / other pleading'],['discovery','Discovery (any method)'],...DISCOVERY_METHODS]
export const PROPERTY_CLAIM_GROUPS = [["Property characterization",[["characterization:separate_property","Separate property"],["characterization:community_property","Community property"],["characterization:inception_of_title","Inception of title"],["characterization:tracing","Tracing"],["characterization:commingling","Commingling"],["characterization:community_presumption","Community-property presumption"]]],["Reimbursement",[["reimbursement:reimbursement","Reimbursement claim"],["reimbursement:mortgage_payments","Mortgage / principal payments"],["reimbursement:capital_improvements","Capital improvements"],["reimbursement:debt_payments","Debt payments"],["reimbursement:estate_contributions","Contributions between marital estates"],["reimbursement:economic_contribution","Economic contribution (historical)"],["reimbursement:equitable_lien","Equitable lien"]]],["Property division",[["division:just_and_right","Just and right division"],["division:disproportionate_division","Disproportionate / unequal division"],["division:valuation","Valuation"],["division:division_of_property","Division of marital property"]]],["Fraud on the community",[["fraud:fraud_community","Fraud on the community"],["fraud:actual_fraud","Actual fraud"],["fraud:constructive_fraud","Constructive fraud"],["fraud:waste","Waste / dissipation"],["fraud:reconstituted_estate","Reconstituted estate"]]],["Specific assets",[["assets:retirement_accounts","Retirement / pension accounts"],["assets:businesses","Business interests / goodwill"],["assets:real_estate","Real estate / marital residence"],["assets:gifts","Gifts"],["assets:inheritance","Inheritance"],["assets:stock_options","Stock options / equity compensation"]]],["Marital liabilities",[["liabilities:community_debt","Community debt"],["liabilities:separate_debt","Separate debt"],["liabilities:tax_liabilities","Tax liabilities"]]],["Marital agreements",[["agreements:premarital_agreement","Premarital agreement"],["agreements:partition_agreement","Partition / exchange agreement"],["agreements:property_msa","Property-related mediated settlement agreement"]]],["Post-divorce property",[["post_divorce:property_enforcement","Property enforcement"],["post_divorce:property_clarification","Clarification of property division"],["post_divorce:omitted_assets","Omitted assets"],["post_divorce:undivided_property","Division of undivided property"]]]]
const propertyLabels=new Map(PROPERTY_CLAIM_GROUPS.flatMap(([,items])=>items))
export const isFamilyFacet = value => /^(tag|issue|order|history|origin|action|discovery_dispute|relief_notice|property_claim|evidence_rule|civil_rule|exhibit_issue|exhibit_type):/.test(value)
export const RULE_FAMILIES = [['TRE','evidence_rule','Texas Rules of Evidence'],['TRCP','civil_rule','Texas Rules of Civil Procedure']]
export const ruleTagNames = row => (row.rule_tags||[]).map(r=>r.family+' '+r.number+(r.subsections?.length?' '+r.subsections.join(', '):'')+(r.status==='verified'?' (verified discussion)':r.status==='discussion_candidate'?' (discussion candidate)':' (citation only)')+(r.referenceQuality==='historical_or_unmatched'?' (historical or unmatched rule)':''))
export const EXHIBIT_ISSUE_TYPES=[['any','Any exhibit-admissibility dispute'],['admission','Admission challenged'],['exclusion','Exclusion challenged'],['admissibility','Other admissibility dispute'],['strong','Any stronger challenge signal']]
export const EXHIBIT_TYPES=[{"tag":"communication","parent":null,"label":"Communications"},{"tag":"text_message","parent":"communication","label":"Text messages / SMS"},{"tag":"email","parent":"communication","label":"Email"},{"tag":"social_media","parent":"communication","label":"Social media / app messages"},{"tag":"letters","parent":"communication","label":"Letters / written correspondence"},{"tag":"phone_contact","parent":"communication","label":"Call logs / voicemail"},{"tag":"photo","parent":null,"label":"Photographs / still images"},{"tag":"screenshot","parent":"photo","label":"Screenshots / screen captures"},{"tag":"video","parent":null,"label":"Videos"},{"tag":"audio","parent":null,"label":"Audio recordings"},{"tag":"document","parent":null,"label":"Documents / records"},{"tag":"business_record","parent":"document","label":"Business records / custodian affidavit"},{"tag":"payroll","parent":"document","label":"Pay stubs / income / payroll records"},{"tag":"banking","parent":"document","label":"Bank / credit card statements"},{"tag":"tax","parent":"document","label":"Tax returns / W-2 / 1099"},{"tag":"investment","parent":"document","label":"Investment / retirement / pension records"},{"tag":"real_property","parent":"document","label":"Property title / deeds / closing documents"},{"tag":"valuation","parent":"document","label":"Appraisals / valuation reports"},{"tag":"financial","parent":"document","label":"Financial statements / inventories / balance sheets"},{"tag":"debt_loan","parent":"document","label":"Loans / mortgages / debt records"},{"tag":"insurance","parent":"document","label":"Insurance records / policies"},{"tag":"receipts","parent":"document","label":"Invoices / receipts / expense records"},{"tag":"agreement","parent":"document","label":"Contracts / settlement / marital agreements"},{"tag":"court_record","parent":"document","label":"Court orders / pleadings / judicial records"},{"tag":"discovery_record","parent":"document","label":"Discovery responses / deposition transcripts"},{"tag":"affidavit","parent":"document","label":"Affidavits / sworn statements / declarations"},{"tag":"expert_report","parent":"document","label":"Expert reports / evaluations"},{"tag":"medical","parent":"document","label":"Medical / mental-health / treatment records"},{"tag":"school","parent":"document","label":"School / childcare records"},{"tag":"agency","parent":"document","label":"DFPS / CPS / government agency records"},{"tag":"law_enforcement","parent":"document","label":"Police / criminal records"},{"tag":"official","parent":"document","label":"Official / vital / identification records"},{"tag":"employment","parent":"document","label":"Employment / personnel records"},{"tag":"calendar","parent":"document","label":"Calendars / diaries / logs / journals"},{"tag":"summary","parent":"document","label":"Charts / spreadsheets / summaries / demonstratives"},{"tag":"digital_data","parent":null,"label":"Electronic / device data"},{"tag":"location","parent":"digital_data","label":"GPS / location data"},{"tag":"tangible","parent":null,"label":"Tangible / physical items"},{"tag":"other","parent":null,"label":"Other / composite exhibits"},{"tag":"unspecified","parent":null,"label":"Unspecified exhibit"}]
export const exhibitDisputeNames=row=>{const d=row.exhibit_disputes;if(!d)return [];const direction=(d.directions||[]).map(v=>({admission:'admission',exclusion:'exclusion',admissibility:'admissibility'}[v]||v)).join(' / ');const types=(d.types||[]).map(v=>v.label).join(', ');return ['Exhibit dispute: '+direction+(types?' — '+types:'')+' ('+(d.confidence==='verified'?'verified':d.confidence==='strong_signal'?'strong candidate':'needs review')+')']}
export const isRuleFacet = value => /^(evidence_rule|civil_rule):/.test(value)
export const propertyClaimNames = row => (row.property_claim_tags||[]).map(id=>propertyLabels.get(id)).filter(Boolean).map(label=>label+' (property candidate)')
export function discoveryNoticeNames(row) {
 const d=row.discovery_notice
 if(!d)return []
 const label=(types,id)=>types.find(([key])=>key===id)?.[1]||id
 const names=[]
 if(d.discovery_status && d.discovery_status!=='no_signal')names.push('Discovery dispute'+(d.discovery_methods?.length?': '+d.discovery_methods.map(id=>label(DISCOVERY_METHODS,id)).join(', '):'')+' (candidate)')
 if(d.notice_status && d.notice_status!=='no_signal')names.push('Notice of relief'+(d.notice_sources?.length?': '+d.notice_sources.map(id=>label(RELIEF_NOTICE_TAGS,id)).join(', '):'')+(d.notice_discovery_methods?.length?' — '+d.notice_discovery_methods.map(id=>label(DISCOVERY_METHODS,id)).join(', '):'')+' (candidate)')
 return names
}
export const isCaseFacet = value => isFamilyFacet(value)||isProceedingFacet(value)
const facetLabels = new Map([...FAMILY_ISSUE_GROUPS.flatMap(([,items])=>items),...ENFORCED_ORDER_TAGS,...MARITAL_HISTORY_TAGS])
export function familyFacetNames(row) {
 const facets=row.family_facets||{}
 return [...(row.case_tags||[]).map(caseTagName), ...['issue','order','history'].flatMap(kind=>(facets[kind]||[]).map(id=>facetLabels.get(id)||id)), ...discoveryNoticeNames(row),...propertyClaimNames(row), ...ruleTagNames(row), ...exhibitDisputeNames(row)]
}
export const caseTagName = tag => CASE_TAGS.find(([id])=>id===tag)?.[1] || tag
export const citationCountLabel = count => count == null ? 'Citation count unavailable' : 'Cited by '+Number(count).toLocaleString()+' opinions'
export const COURTS = ['Supreme Court of Texas','Texas Court of Criminal Appeals',
  ...Array.from({length:15},(_,i)=>'Texas Court of Appeals, District '+(i+1))]
export const SOURCE_TYPES = [
  ['case','Case opinions'],['statute','Statutes / codes'],['rule','Court rules'],
  ['constitution','Constitution'],['regulation','Administrative rules'],['other','Other legal authorities'],['private','My uploaded PDFs']
]
export const EMPTY_FILTERS = {sources:SOURCE_TYPES.filter(([id])=>id!=='private').map(([id])=>id),collections:[],courts:[],topics:[],types:[],fromYear:'',toYear:'',sort:'relevance'}

export function searchArgs(expressions, filters, page=0, size=20) {
  if (!filters || !['courts','topics','types'].every(k=>Array.isArray(filters[k]) && filters[k].length <= 50 && filters[k].every(v=>typeof v==='string' && v.length<=120)) || !['relevance','newest','oldest','most_cited'].includes(filters.sort)) throw new Error('Invalid filters.')
  const from = filters.fromYear ? Number(filters.fromYear) : null
  const to = filters.toYear ? Number(filters.toYear) : null
  if ([from,to].some(y=>y!==null && (!Number.isInteger(y)||y<1840||y>9999)) || (from && to && from>to)) throw new Error('Enter a valid year range (1840 or later).')
  if (expressions.length > 12) throw new Error('Use no more than 12 search steps.')
  return {p_queries:expressions.map(compileBoolean),p_courts:filters.courts,p_topics:filters.topics,p_types:filters.types,
    p_from_year:from,p_to_year:to,p_sort:filters.sort,p_offset:page*size,p_limit:size}
}

export function legalSearchArgs(expressions,filters,page=0,size=20) {
  const args=searchArgs(expressions,filters,page,size)
  const sources=filters.sources ?? ['case']
  const collections=filters.collections ?? []
  if (!Array.isArray(sources)||!sources.length||sources.some(s=>!SOURCE_TYPES.some(([id])=>id===s))) throw new Error('Select at least one document type.')
  if (!Array.isArray(collections)||collections.length>50||collections.some(v=>typeof v!=='string'||v.length>200)) throw new Error('Invalid code or rule collection.')
  if(collections.some(v=>isProceedingFacet(v)&&!PROCEEDING_TYPES.some(([id])=>v==='proceeding:'+id))) throw new Error('Invalid proceeding type.')
  if(collections.some(v=>v.startsWith('origin:')&&!ORIGIN_TYPES.some(([id])=>v==='origin:'+id)||v.startsWith('action:')&&!TRIAL_ACTION_TYPES.some(([id])=>v==='action:'+id))) throw new Error('Invalid trial-court classification.')
  if(collections.some(v=>v.startsWith('discovery_dispute:')&&!DISCOVERY_DISPUTE_TAGS.some(([id])=>v==='discovery_dispute:'+id)||v.startsWith('relief_notice:')&&!RELIEF_NOTICE_TAGS.some(([id])=>v==='relief_notice:'+id))) throw new Error('Invalid discovery or relief notice tag.')
  if(collections.some(v=>v.startsWith('exhibit_issue:')&&!EXHIBIT_ISSUE_TYPES.some(([id])=>v==='exhibit_issue:'+id)||v.startsWith('exhibit_type:')&&!EXHIBIT_TYPES.some(({tag})=>v==='exhibit_type:'+tag))) throw new Error('Invalid exhibit dispute or exhibit type filter.')
  if(collections.some(v=>isRuleFacet(v)&&!/^(evidence_rule|civil_rule):(any|[0-9]{1,4}[a-z]?(\.[0-9]{1,3})?)$/.test(v))) throw new Error('Invalid Texas rule filter.')
  if(collections.some(v=>v.startsWith('property_claim:')&&!propertyLabels.has(v.slice('property_claim:'.length)))) throw new Error('Invalid property claim tag.')
  if(collections.some(isCaseFacet)&&!sources.includes('case')) throw new Error('Case filters require case opinions.')
  return {...args,p_sources:collections.some(isCaseFacet)&&sources.includes('case')?['case']:sources,p_collections:collections}
}

// Native links support browser context menus, modifier-click, bookmarks, and
// direct opening. Search terms stay in the URL fragment (not server requests).
export function legalDocumentHref(row, expressions=[]) {
  const kind=row.source_type||'case'
  const params=new URLSearchParams({document:row.id,source:kind})
  for(const expression of expressions.slice(0,12)) if(typeof expression==='string'&&expression.length<=600) params.append('q',expression)
  return '#case_search?'+params.toString()
}
export function readLegalDocumentHash(hash) {
  if(typeof hash!=='string'||!hash.startsWith('#case_search?')) return null
  const params=new URLSearchParams(hash.slice('#case_search?'.length))
  const id=params.get('document'),source=params.get('source')||'case'
  if(!id||id.length>250||!SOURCE_TYPES.some(([kind])=>kind===source))return null
  const expressions=params.getAll('q').slice(0,12)
  try{return {row:{id,source_type:source},queries:expressions.map(compileBoolean),expressions}}catch{return {row:{id,source_type:source},queries:[],expressions:[]}}
}
export function compactLegalExcerpt(value) {
  const text=String(value||'').replace(/\s+/g,' ').trim()
  const first=text.indexOf('[[')
  if(first>140) return '… '+text.slice(Math.max(0,text.lastIndexOf(' ',first-100)+1))
  return text
}
