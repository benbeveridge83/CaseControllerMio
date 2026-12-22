// Convert a bounded, explicit Boolean grammar into PostgreSQL tsquery syntax.
// No SQL is generated. All expressions are passed as RPC parameters.
export function compileBoolean(input) {
  if (typeof input !== 'string' || input.length > 600) throw new Error('Enter up to 600 characters per search.')
  const tokens = []
  const scanner = /[\s.,;:\-]+|"([^"]*)"|([()]|[&|!])|([\p{L}\p{N}]+(?:[.'’][\p{L}\p{N}]+)*\*?)/guy
  let pos = 0
  while (pos < input.length) {
    scanner.lastIndex = pos
    const m = scanner.exec(input)
    if (!m) throw new Error('Unsupported character near "' + input.slice(pos,pos+15) + '". Use words, quotes, parentheses, AND, OR, NOT or a trailing *.')
    pos = scanner.lastIndex
    if (/^[\s.,;:\-]+$/.test(m[0])) continue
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
export const COURTS = ['Supreme Court of Texas','Texas Court of Criminal Appeals',
  ...Array.from({length:15},(_,i)=>'Texas Court of Appeals, District '+(i+1))]
export const EMPTY_FILTERS = {courts:[],topics:[],types:[],fromYear:'',toYear:'',sort:'relevance'}

export function searchArgs(expressions, filters, page=0, size=20) {
  if (!filters || !['courts','topics','types'].every(k=>Array.isArray(filters[k]) && filters[k].length <= 50 && filters[k].every(v=>typeof v==='string' && v.length<=120)) || !['relevance','newest','oldest'].includes(filters.sort)) throw new Error('Invalid filters.')
  const from = filters.fromYear ? Number(filters.fromYear) : null
  const to = filters.toYear ? Number(filters.toYear) : null
  if ([from,to].some(y=>y!==null && (!Number.isInteger(y)||y<1840||y>9999)) || (from && to && from>to)) throw new Error('Enter a valid year range (1840 or later).')
  if (expressions.length > 12) throw new Error('Use no more than 12 search steps.')
  return {p_queries:expressions.map(compileBoolean),p_courts:filters.courts,p_topics:filters.topics,p_types:filters.types,
    p_from_year:from,p_to_year:to,p_sort:filters.sort,p_offset:page*size,p_limit:size}
}
