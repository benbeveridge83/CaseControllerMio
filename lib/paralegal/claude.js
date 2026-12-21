import { readVercelOidcToken } from './oidc.js'

const DEFAULT_MODEL = 'claude-sonnet-5'
const MAX_MESSAGE = 5000
const MAX_HISTORY = 12

function boundedHistory(history = []) {
  if (!Array.isArray(history)) return []
  return history.slice(-MAX_HISTORY).map((entry) => ({
    role: entry?.role === 'assistant' ? 'assistant' : 'user',
    content: String(entry?.content || '').slice(0, MAX_MESSAGE)
  })).filter((entry) => entry.content.trim())
}

export async function askClaudeParalegal({apiKey, gatewayKey, openaiKey, openaiModel, fetchImpl = fetch, message, history = [], snapshot = [], model = DEFAULT_MODEL}) {
  const question = String(message || '').trim()
  if (!question) throw Object.assign(new Error('Ask Paralegal a question first.'), {code:'INVALID_MESSAGE'})
  if (question.length > MAX_MESSAGE) throw Object.assign(new Error('That request is too long for this preview.'), {code:'INVALID_MESSAGE'})
  if (!Array.isArray(snapshot) || snapshot.length > 200) throw Object.assign(new Error('The Need to Set snapshot is invalid or too large.'), {code:'INVALID_SNAPSHOT'})

  const system = [
    'You are Paralegal, an AI assistant inside Case Controller Mio for a Texas family-law office.',
    'This preview is read-only. Use only the Need to Set snapshot supplied with the request.',
    'Do not claim an email was sent, a calendar was changed, a filing was made, a website was checked, or a workflow step was completed.',
    'Distinguish saved facts from recommendations. If the snapshot does not contain the answer, say what information is missing.',
    'Be concise and practical. Refer to matters by the names supplied in the snapshot.'
  ].join(' ')
  const context = `Current Need to Set snapshot (JSON):\n${JSON.stringify(snapshot)}\n\nUser request: ${question}`
  const messages = [...boundedHistory(history), {role:'user', content:context}]
  return requestParalegalModel({apiKey, gatewayKey, openaiKey, openaiModel, fetchImpl, model, system, messages, maxTokens:1200})
}

export async function requestParalegalModel({apiKey, gatewayKey, openaiKey, openaiModel, fetchImpl=fetch, model=DEFAULT_MODEL, system, messages, maxTokens}) {
  const directKey = String(apiKey || '').trim()
  let gatewayToken = String(gatewayKey || '').trim()
  // Vercel OIDC: the token is delivered in the x-vercel-oidc-token request header
  // (with a VERCEL_OIDC_TOKEN env fallback), not an OIDC_TOKEN_URL env var.
  if (!gatewayToken) gatewayToken = readVercelOidcToken(process.env)
  // Confidential case data must route through the AI Gateway so zero-data-retention
  // / no-training is enforced by the gateway itself; a direct Anthropic/OpenAI key
  // would bypass that enforcement.
  const zeroRetention = process.env.AI_ZERO_DATA_RETENTION === 'true' || process.env.AI_ZERO_DATA_RETENTION === '1'
  if (zeroRetention && !gatewayToken) {
    throw Object.assign(new Error('Confidential case data requires AI Gateway routing; direct-provider fallback is not permitted.'), {code:'GATEWAY_REQUIRED', statusCode:503})
  }
  if (!gatewayToken && !directKey && openaiKey) {
    return requestOpenAI({key:openaiKey, model:openaiModel, fetchImpl, system, messages, maxTokens})
  }
  if (!gatewayToken && !directKey) throw Object.assign(new Error('Mio’s AI service is not configured.'), {code:'CLAUDE_NOT_CONFIGURED',statusCode:503})
  const useGateway = !!gatewayToken
  const endpoint = useGateway ? 'https://ai-gateway.vercel.sh/v1/messages' : 'https://api.anthropic.com/v1/messages'
  const headers = useGateway
    ? {'content-type':'application/json',Authorization:`Bearer ${gatewayToken}`}
    : {'content-type':'application/json','x-api-key':directKey,'anthropic-version':'2023-06-01'}
  const requestModel = useGateway && !String(model).includes('/') ? `anthropic/${model}` : model
  const response = await fetchImpl(endpoint, {
    method:'POST',
    headers,
    body:JSON.stringify({model:requestModel, max_tokens:maxTokens, system, messages}),
    signal:AbortSignal.timeout(45000)
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw Object.assign(new Error(`Claude request failed with status ${response.status || 'unknown'}.`), {code:'CLAUDE_REQUEST_FAILED', statusCode:502})
  }
  const text = (Array.isArray(data.content) ? data.content : []).filter((block) => block?.type === 'text').map((block) => block.text).join('\n').trim()
  if (!text) throw Object.assign(new Error('Claude returned no readable response.'), {code:'CLAUDE_EMPTY_RESPONSE', statusCode:502})
  return {text, model:data.model || requestModel, usage:{inputTokens:Number(data.usage?.input_tokens)||0, outputTokens:Number(data.usage?.output_tokens)||0}, provider:useGateway?'vercel-ai-gateway':'anthropic'}
}

const OPENAI_RESEARCH_MODELS = ['gpt-6-luna', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5-mini', 'gpt-4.1-mini']

async function requestOpenAI({key, model, fetchImpl, system, messages, maxTokens}) {
  const headers = {'Content-Type':'application/json',Authorization:`Bearer ${key}`}
  const signal = AbortSignal.timeout(45000)
  const preferred = model || OPENAI_RESEARCH_MODELS[0]
  const generate = requestModel => fetchImpl('https://api.openai.com/v1/responses', {
    method:'POST', headers, signal,
    body:JSON.stringify({model:requestModel, instructions:system, input:messages, max_output_tokens:maxTokens + 1200, store:false})
  })
  let selected = preferred
  let response = await generate(selected)
  if (response.status === 404) {
    const catalog = await fetchImpl('https://api.openai.com/v1/models', {headers,signal}).catch(() => null)
    const payload = catalog?.ok ? await catalog.json().catch(() => ({})) : {}
    const available = new Set((Array.isArray(payload.data) ? payload.data : []).map(item => item.id))
    const candidates = OPENAI_RESEARCH_MODELS.filter(name => name !== preferred)
    const ordered = available.size
      ? [...candidates.filter(name => available.has(name)), ...candidates.filter(name => !available.has(name))]
      : candidates
    for (const candidate of ordered.slice(0,3)) {
      selected = candidate
      response = await generate(selected)
      if (response.status !== 404) break
    }
  }
  const payload = await response.json().catch(() => ({}))
  if (response.status === 404) throw Object.assign(new Error('The configured AI connection could not find an available research model.'), {statusCode:503})
  if (!response.ok) throw Object.assign(new Error(`Mio’s AI service returned status ${response.status}.`), {statusCode:502})
  const text = (payload.output_text || (payload.output || []).flatMap(item => item.content || [])
    .filter(block => block.type === 'output_text').map(block => block.text).join('\n')).trim()
  if (!text) throw Object.assign(new Error('Mio’s AI service returned no readable response.'), {statusCode:502})
  return {text, model:payload.model || selected, provider:'openai', usage:{
    inputTokens:Number(payload.usage?.input_tokens)||0, outputTokens:Number(payload.usage?.output_tokens)||0
  }}
}
