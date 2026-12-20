// Provider abstraction for the Paralegal agent.
//
// Primary path is Vercel AI Gateway (server-side OIDC token or AI_GATEWAY_API_KEY)
// to Anthropic Claude. OpenAI and DeepSeek are supported through the same gateway
// using the vendor-prefixed model-identifier convention. Confidentiality is
// enforced server-side: the agent refuses to run against a provider that has not
// been approved for zero-data-retention / no-training, and never silently falls
// back to a less-confidential provider.

export const DEFAULT_MODEL = 'anthropic/claude-sonnet-5.5'
export const GATEWAY_MESSAGES_URL = 'https://ai-gateway.vercel.sh/v1/messages'

// Providers the firm has reviewed as supporting zero-data-retention and no-training.
// This is an explicit allowlist, not feature detection.
export const CONFIDENTIAL_PROVIDERS = Object.freeze(['anthropic'])

export function resolveModel(model = '') {
  const bare = String(model || '').trim() || DEFAULT_MODEL
  if (bare.includes('/')) {
    const [vendor, ...rest] = bare.split('/')
    const name = rest.join('/')
    if (vendor.startsWith('anthropic')) return { provider: 'anthropic', gatewayModel: bare, directModel: name, vendor: 'anthropic' }
    if (vendor.startsWith('openai')) return { provider: 'openai', gatewayModel: bare, directModel: bare, vendor: 'openai' }
    if (vendor.startsWith('deepseek')) return { provider: 'deepseek', gatewayModel: bare, directModel: bare, vendor: 'deepseek' }
    return { provider: vendor, gatewayModel: bare, directModel: name, vendor }
  }
  if (/claude/i.test(bare)) return { provider: 'anthropic', gatewayModel: `anthropic/${bare}`, directModel: bare, vendor: 'anthropic' }
  if (/gpt|o1|o3|o4/i.test(bare)) return { provider: 'openai', gatewayModel: `openai/${bare}`, directModel: bare, vendor: 'openai' }
  if (/deepseek/i.test(bare)) return { provider: 'deepseek', gatewayModel: `deepseek/${bare}`, directModel: bare, vendor: 'deepseek' }
  return { provider: 'anthropic', gatewayModel: `anthropic/${bare}`, directModel: bare, vendor: 'anthropic' }
}

export function resolveConfig({ model = '', env = process.env } = {}) {
  const resolved = resolveModel(model || env.PARALEGAL_MODEL || env.ANTHROPIC_MODEL || DEFAULT_MODEL)
  const gatewayApiKey = String(env.AI_GATEWAY_API_KEY || env.VERCEL_OIDC_TOKEN || '').trim()
  const directKey = resolved.provider === 'anthropic' ? String(env.ANTHROPIC_API_KEY || '').trim() : ''
  const oidcEnabled = Boolean(env.OIDC_TOKEN_URL)
  const zeroRetention = env.AI_ZERO_DATA_RETENTION === 'true' || env.AI_ZERO_DATA_RETENTION === '1'
  const dataMode = String(env.PARALEGAL_DATA_MODE || 'synthetic').trim().toLowerCase() === 'live' ? 'live' : 'synthetic'
  return {
    ...resolved,
    gatewayApiKey,
    directKey,
    oidcEnabled,
    zeroRetention,
    dataMode,
    maxTokens: Number(env.PARALEGAL_MAX_TOKENS || 4096),
    maxSteps: Number(env.PARALEGAL_MAX_STEPS || 10),
    maxRequests: Number(env.PARALEGAL_MAX_REQUESTS || 20),
    timeoutMs: Number(env.PARALEGAL_REQUEST_TIMEOUT_MS || 60000),
  }
}

// Fetch the Vercel OIDC token at runtime. Vercel injects OIDC_TOKEN_URL when OIDC
// (Team issuer) is enabled on the project; the endpoint returns a fresh JWT. This
// mirrors @vercel/oidc's getVercelOidcToken() without adding a dependency.
async function fetchVercelOidcToken(env = process.env, fetchImpl = fetch) {
  const url = String(env.OIDC_TOKEN_URL || '').trim()
  if (!url) throw Object.assign(new Error('OIDC_TOKEN_URL is not set.'), { code: 'OIDC_NOT_CONFIGURED' })
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw Object.assign(new Error(`OIDC token endpoint returned ${response.status}.`), { code: 'OIDC_TOKEN_FAILED' })
  const token = (await response.text()).trim()
  if (!token) throw Object.assign(new Error('OIDC token endpoint returned an empty token.'), { code: 'OIDC_TOKEN_EMPTY' })
  return token
}

// Resolve the actual authentication for a gateway request. Secret-free: callers
// see only { mode, token, error } and must never log the token.
export async function resolveAuth(config, { env = process.env, fetchImpl = fetch } = {}) {
  if (config.gatewayApiKey) return { mode: 'gateway_api_key', token: config.gatewayApiKey }
  if (config.oidcEnabled) {
    try {
      const token = await fetchVercelOidcToken(env, fetchImpl)
      return { mode: 'oidc', token }
    } catch (error) {
      return { mode: 'oidc', token: '', error: error.message || 'OIDC token unavailable.' }
    }
  }
  if (config.directKey) {
    // Direct-provider fallback is forbidden when confidentiality (zero-data-retention)
    // is required: it would bypass the AI Gateway's ZDR/no-training enforcement.
    if (config.zeroRetention) return { mode: 'none', token: '', error: 'Direct provider fallback is forbidden when zero-data-retention is required.' }
    return { mode: 'direct', token: config.directKey }
  }
  return { mode: 'none', token: '', error: 'The AI provider is not configured for this environment.' }
}

export function assertConfidentiality(config) {
  if (config.zeroRetention && !CONFIDENTIAL_PROVIDERS.includes(config.provider)) {
    throw Object.assign(new Error(`Provider "${config.provider}" has not been approved for confidential case data (zero-data-retention/no-training required).`), { code: 'PROVIDER_CONFIDENTIALITY_REJECTED', statusCode: 503 })
  }
  return config
}

// Convert OpenAI function-calling schemas to Anthropic tool definitions.
export function toAnthropicTools(schemas = []) {
  return (schemas || []).map((schema) => {
    const fn = schema?.function || schema || {}
    return {
      name: fn.name,
      description: fn.description || '',
      input_schema: fn.parameters || { type: 'object', properties: {} },
    }
  })
}

export function buildAnthropicRequest({ config, auth, system, messages, tools = [], maxTokens }) {
  const headers = { 'content-type': 'application/json' }
  const viaGateway = auth.mode === 'gateway_api_key' || auth.mode === 'oidc'
  if (viaGateway) headers.Authorization = `Bearer ${auth.token}`
  else if (auth.mode === 'direct') { headers['x-api-key'] = auth.token; headers['anthropic-version'] = '2023-06-01' }
  const body = { model: config.gatewayModel, max_tokens: maxTokens || config.maxTokens, system, messages }
  if (tools.length) body.tools = tools
  return { url: viaGateway ? GATEWAY_MESSAGES_URL : 'https://api.anthropic.com/v1/messages', headers, body }
}

export function parseAnthropicResponse(data = {}) {
  const content = Array.isArray(data.content) ? data.content : []
  const text = content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n').trim()
  const toolCalls = content.filter((b) => b?.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, toolset_name: b.toolset_name || '', input: b.input || {} }))
  return {
    text,
    toolCalls,
    stopReason: data.stop_reason || (toolCalls.length ? 'tool_use' : 'end_turn'),
    usage: { inputTokens: Number(data.usage?.input_tokens) || 0, outputTokens: Number(data.usage?.output_tokens) || 0 },
    model: data.model || '',
  }
}

// A safe, secret-free summary of the resolved provider configuration for the
// settings UI and diagnostics. Never includes the gateway key or direct key.
export function describeConfig(config) {
  const cfg = resolveConfig(config)
  const authMode = cfg.gatewayApiKey ? 'gateway_api_key' : (cfg.oidcEnabled ? 'oidc' : (cfg.directKey ? 'direct' : 'none'))
  return {
    model: cfg.gatewayModel,
    provider: cfg.provider,
    vendor: cfg.vendor,
    authMode,
    gatewayConfigured: authMode !== 'none',
    oidcEnabled: cfg.oidcEnabled,
    zeroDataRetention: cfg.zeroRetention,
    dataMode: cfg.dataMode,
    confidentialityApproved: CONFIDENTIAL_PROVIDERS.includes(cfg.provider),
    maxTokens: cfg.maxTokens,
    maxSteps: cfg.maxSteps,
    maxRequests: cfg.maxRequests,
    timeoutMs: cfg.timeoutMs,
  }
}

