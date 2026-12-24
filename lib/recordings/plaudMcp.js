// PLAUD MCP client + OAuth 2.1 (PKCE) helpers.
//
// Pure, deterministic logic with an injectable `fetch` so it is unit-testable
// without real credentials. Talks to the hosted PLAUD MCP server over the
// Streamable HTTP transport (JSON-RPC 2.0) with a Bearer access token obtained
// via the Authorization Code + PKCE flow. No Supabase, no DOM, no token storage
// here — storage lives in plaudTokenStore.js (service-role only).

import { createHash, randomBytes } from 'node:crypto'

// Verified against https://mcp.plaud.ai/.well-known/oauth-authorization-server and
// the live authorize endpoint. PLAUD issues no fixed third-party client_id: each
// deployment registers its own client via `registerUrl` (RFC 7591) and uses the
// returned self-describing client_id. The only accepted scope is `recordingInfo`.
export const PLAUD_MCP = Object.freeze({
  serverUrl: 'https://mcp.plaud.ai/mcp',
  authorizationUrl: 'https://mcp.plaud.ai/authorize',
  tokenUrl: 'https://mcp.plaud.ai/token',
  revokeUrl: 'https://mcp.plaud.ai/revoke',
  registerUrl: 'https://mcp.plaud.ai/register',
  defaultScopes: 'recordingInfo',
  protocolVersion: '2025-06-18',
})

// ---------------------------------------------------------------------------
// PKCE (RFC 7636, S256)
// ---------------------------------------------------------------------------

export function base64Url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function randomVerifier(byteLength = 32) {
  return base64Url(randomBytes(byteLength))
}

export function codeChallengeFromVerifier(verifier) {
  return base64Url(createHash('sha256').update(String(verifier || '')).digest())
}

export async function generatePkcePair() {
  const codeVerifier = randomVerifier(32)
  return { codeVerifier, codeChallenge: codeChallengeFromVerifier(codeVerifier) }
}

export function buildAuthorizationUrl({ authorizationUrl = PLAUD_MCP.authorizationUrl, clientId = '', redirectUri = '', scopes = PLAUD_MCP.defaultScopes, codeChallenge = '', state = '' } = {}) {
  const url = new URL(authorizationUrl)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('redirect_uri', redirectUri)
  if (scopes) url.searchParams.set('scope', scopes)
  url.searchParams.set('code_challenge', codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  if (state) url.searchParams.set('state', state)
  return url.toString()
}

// ---------------------------------------------------------------------------
// Dynamic client registration (RFC 7591)
// ---------------------------------------------------------------------------

export async function registerClient({ registerUrl = PLAUD_MCP.registerUrl, clientName = 'case-controller-mio', redirectUris = [], fetchImpl = fetch } = {}) {
  const res = await fetchImpl(registerUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      code_challenge_methods: ['S256'],
    }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw Object.assign(new Error(data.error_description || data.error || `Client registration failed (${res.status}).`), { code: data.error || 'REGISTRATION_FAILED', statusCode: res.status })
  }
  if (!data.client_id) {
    throw Object.assign(new Error('Client registration did not return a client_id.'), { code: 'REGISTRATION_FAILED', statusCode: 502 })
  }
  return data
}

// ---------------------------------------------------------------------------
// Token exchange / refresh / revoke
// ---------------------------------------------------------------------------

async function tokenRequest({ tokenUrl, params, clientId, clientSecret, fetchImpl }) {
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }
  if (clientId && clientSecret) {
    headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`
  }
  const res = await fetchImpl(tokenUrl, { method: 'POST', headers, body: new URLSearchParams(params) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw Object.assign(new Error(data.error_description || data.error || `Token request failed (${res.status}).`), {
      code: data.error || 'TOKEN_REQUEST_FAILED', statusCode: res.status,
    })
  }
  return data
}

export async function exchangeAuthorizationCode({ tokenUrl = PLAUD_MCP.tokenUrl, clientId = '', clientSecret = '', redirectUri = '', code = '', codeVerifier = '', fetchImpl = fetch } = {}) {
  const params = { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: codeVerifier }
  if (!clientSecret) params.client_id = clientId // public client (PKCE)
  return tokenRequest({ tokenUrl, params, clientId, clientSecret: clientSecret || null, fetchImpl })
}


// ---------------------------------------------------------------------------
// Streamable HTTP MCP client (JSON-RPC 2.0)
// ---------------------------------------------------------------------------

function parseMcpResponse(text) {
  const trimmed = String(text || '').trim()
  if (!trimmed) return { result: null }
  try { return JSON.parse(trimmed) } catch {}
  const lines = trimmed.split(/\r?\n/).filter((line) => line.startsWith('data:'))
  if (!lines.length) return { result: null }
  const last = lines[lines.length - 1].slice(5).trim()
  try { return JSON.parse(last) } catch { return { result: null } }
}

export function createPlaudMcpClient({ serverUrl = PLAUD_MCP.serverUrl, getAccessToken = async () => '', fetchImpl = fetch, clientInfo = { name: 'case-controller-mio', version: '0.0.0' } } = {}) {
  let requestId = 0

  async function rpc(method, params = {}) {
    const token = await getAccessToken()
    const res = await fetchImpl(serverUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++requestId, method, params }),
    })
    const text = await res.text()
    const data = parseMcpResponse(text)
    if (!res.ok) {
      throw Object.assign(new Error(data?.error?.message || `MCP request failed (${res.status}).`), { code: data?.error?.code || 'MCP_HTTP_ERROR', statusCode: res.status })
    }
    if (data?.error) {
      throw Object.assign(new Error(data.error.message || 'MCP error.'), { code: data.error.code || 'MCP_ERROR', statusCode: res.status })
    }
    return data?.result
  }

  async function callTool(name, args = {}) {
    const result = await rpc('tools/call', { name, arguments: args })
    if (result?.structuredContent) return result.structuredContent
    if (Array.isArray(result?.content)) {
      const textParts = result.content.filter((item) => item?.type === 'text' && typeof item.text === 'string').map((item) => item.text)
      if (textParts.length === 1) {
        try { return JSON.parse(textParts[0]) } catch { return { text: textParts[0] } }
      }
      return { text: textParts.join('\n') }
    }
    return result
  }

  return Object.freeze({
    initialize: () => rpc('initialize', { protocolVersion: PLAUD_MCP.protocolVersion, capabilities: {}, clientInfo }),
    listTools: () => rpc('tools/list', {}),
    callTool,
    listFiles: (args = {}) => callTool('list_files', args),
    getFile: (fileId, args = {}) => callTool('get_file', { file_id: fileId, ...args }),
    getTranscript: (fileId) => callTool('get_transcript', { file_id: fileId }),
    getNote: (fileId) => callTool('get_note', { file_id: fileId }),
    getCurrentUser: () => callTool('get_current_user', {}),
  })
}

export async function refreshAccessToken({ tokenUrl = PLAUD_MCP.tokenUrl, clientId = '', clientSecret = '', refreshToken = '', fetchImpl = fetch } = {}) {
  const params = { grant_type: 'refresh_token', refresh_token: refreshToken }
  if (!clientSecret) params.client_id = clientId
  return tokenRequest({ tokenUrl, params, clientId, clientSecret: clientSecret || null, fetchImpl })
}

export async function revokeToken({ revokeUrl = PLAUD_MCP.revokeUrl, clientId = '', clientSecret = '', token = '', fetchImpl = fetch } = {}) {
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }
  if (clientId && clientSecret) headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`
  const body = new URLSearchParams({ token, ...(clientSecret ? {} : { client_id: clientId }) })
  await fetchImpl(revokeUrl, { method: 'POST', headers, body })
  return true
}
