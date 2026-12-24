// Synthetic tests for the PLAUD MCP client + OAuth helpers + real adapter.
// No network, no credentials — fetch and the MCP client are injected.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PLAUD_MCP,
  base64Url,
  generatePkcePair,
  codeChallengeFromVerifier,
  buildAuthorizationUrl,
  exchangeAuthorizationCode,
  refreshAccessToken,
  registerClient,
  createPlaudMcpClient,
} from '../lib/recordings/plaudMcp.js'
import { signState, verifyState } from '../lib/recordings/plaudOauth.js'
import { mapPlaudFileToRaw, createRealPlaudAdapter } from '../lib/recordings/plaudRealAdapter.js'
import { RECORDING_SOURCES } from '../lib/recordings/providers.js'

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

test('PKCE: verifier/challenge are base64url and S256-derived', async () => {
  const { codeVerifier, codeChallenge } = await generatePkcePair()
  assert.match(codeVerifier, /^[A-Za-z0-9_-]{43}$/)
  assert.match(codeChallenge, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(codeChallenge, codeChallengeFromVerifier(codeVerifier))
  assert.equal(base64Url(Buffer.from('hello')), 'aGVsbG8')
})

test('buildAuthorizationUrl emits Authorization Code + PKCE params', () => {
  const url = buildAuthorizationUrl({
    clientId: 'client_x',
    redirectUri: 'https://app.example/callback',
    scopes: 'recordingInfo',
    codeChallenge: 'challenge',
    state: 'state123',
  })
  const parsed = new URL(url)
  assert.equal(parsed.origin + parsed.pathname, PLAUD_MCP.authorizationUrl)
  assert.equal(parsed.searchParams.get('response_type'), 'code')
  assert.equal(parsed.searchParams.get('client_id'), 'client_x')
  assert.equal(parsed.searchParams.get('redirect_uri'), 'https://app.example/callback')
  assert.equal(parsed.searchParams.get('scope'), 'recordingInfo')
  assert.equal(parsed.searchParams.get('code_challenge'), 'challenge')
  assert.equal(parsed.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(parsed.searchParams.get('state'), 'state123')
})

test('registerClient performs RFC 7591 dynamic registration and returns client_id', async () => {
  let captured
  const fetchImpl = async (url, opts) => {
    captured = { url, body: JSON.parse(opts.body) }
    return jsonResponse({ client_id: 'client_reg_123', client_id_issued_at: 1798077324 })
  }
  const reg = await registerClient({ clientName: 'case-controller-mio', redirectUris: ['https://app.example/callback'], fetchImpl })
  assert.equal(reg.client_id, 'client_reg_123')
  assert.equal(captured.url, PLAUD_MCP.registerUrl)
  assert.equal(captured.body.token_endpoint_auth_method, 'none')
  assert.deepEqual(captured.body.code_challenge_methods, ['S256'])
  assert.deepEqual(captured.body.redirect_uris, ['https://app.example/callback'])
})

test('registerClient surfaces registration failures', async () => {
  const fetchImpl = async () => jsonResponse({ error: 'invalid_redirect_uri', error_description: 'Bad URI' }, 400)
  await assert.rejects(() => registerClient({ redirectUris: ['https://x'], fetchImpl }), /Bad URI/)
})

test('exchangeAuthorizationCode posts PKCE code exchange and returns tokens', async () => {
  let captured
  const fetchImpl = async (url, opts) => {
    captured = { url, body: String(opts.body) }
    return jsonResponse({ access_token: 'at', refresh_token: 'rt', expires_in: 3600, scope: 'files-all' })
  }
  const tokens = await exchangeAuthorizationCode({
    tokenUrl: 'https://mcp.plaud.ai/token',
    clientId: 'client_x',
    redirectUri: 'https://app.example/callback',
    code: 'code1',
    codeVerifier: 'verifier1',
    fetchImpl,
  })
  assert.equal(tokens.access_token, 'at')
  assert.match(captured.body, /grant_type=authorization_code/)
  assert.match(captured.body, /code=code1/)
  assert.match(captured.body, /code_verifier=verifier1/)
  assert.match(captured.body, /client_id=client_x/)
  assert.match(captured.body, /redirect_uri=https%3A%2F%2Fapp\.example%2Fcallback/)
})

test('refreshAccessToken posts refresh grant', async () => {
  const fetchImpl = async (_url, opts) => {
    assert.match(String(opts.body), /grant_type=refresh_token/)
    return jsonResponse({ access_token: 'new-at', expires_in: 3600 })
  }
  const tokens = await refreshAccessToken({ refreshToken: 'rt', fetchImpl })
  assert.equal(tokens.access_token, 'new-at')
})

test('MCP client sends Authorization header and parses tools/call structuredContent', async () => {
  const calls = []
  const fetchImpl = async (url, opts) => {
    calls.push({ url, headers: opts.headers, body: JSON.parse(opts.body) })
    if (calls.length === 1) return jsonResponse({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18' } })
    return jsonResponse({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: JSON.stringify({ files: [{ id: 'r1', name: 'Meeting' }] }) }] } })
  }
  const mcp = createPlaudMcpClient({ getAccessToken: async () => 'tok', fetchImpl })
  await mcp.initialize()

test('real adapter maps PLAUD files into the canonical recording shape', async () => {
  const mcp = {
    getCurrentUser: async () => ({ email: 'ben@example.com' }),
    listFiles: async () => ({ files: [{ id: 'f1', name: 'Client call', created_at: '2026-12-20T10:00:00Z', duration: 125, presigned_url: 'https://dl.example/a.mp4' }] }),
    getFile: async (id) => ({ id, name: 'Client call', created_at: '2026-12-20T10:00:00Z', duration: 125, presigned_url: 'https://dl.example/a.mp4' }),
    getTranscript: async () => ({ segments: [{ start: 0, end: 5, speaker: 'A', text: 'hi' }] }),
    getNote: async () => ({ summary: 'Discussed Q4' }),
  }
  const adapter = createRealPlaudAdapter({ mcp, fetchImpl: async () => new Response('audio', { status: 200, headers: { 'Content-Type': 'audio/mp4' } }) })

  const health = await adapter.health()
  assert.equal(health.connected, true)
  assert.equal(health.account, 'ben@example.com')

  const recent = await adapter.listRecent({})
  assert.equal(recent.length, 1)
  assert.equal(recent[0].source, RECORDING_SOURCES.PLAUD)
  assert.equal(recent[0].sourceRecordingId, 'f1')
  assert.equal(recent[0].title, 'Client call')

  const segs = await adapter.getTranscript('f1')
  assert.equal(segs.length, 1)
  assert.equal(segs[0].speaker, 'A')

  const summary = await adapter.getSummary('f1')
  assert.equal(summary, 'Discussed Q4')

  const audio = await adapter.getAudio('f1')
  assert.equal(audio.contentType, 'audio/mp4')
  assert.equal(audio.bytes.toString(), 'audio')
})

test('mapPlaudFileToRaw handles missing fields and duration heuristics', () => {
  const raw = mapPlaudFileToRaw({ id: 'x', name: 'Rec', duration: 900000 })
  assert.equal(raw.sourceRecordingId, 'x')
  assert.equal(raw.durationSec, 900)
  assert.equal(raw.direction, 'in_person')
  assert.equal(mapPlaudFileToRaw({}).sourceRecordingId, '')
  assert.equal(mapPlaudFileToRaw({}).title, 'Untitled recording')
})

test('OAuth state sign/verify round-trips and rejects tampering', () => {
  const secret = Buffer.alloc(32, 1).toString('base64')
  const token = signState({ codeVerifier: 'v1' }, secret)
  assert.deepEqual(verifyState(token, secret), { codeVerifier: 'v1' })
  assert.equal(verifyState(token + 'x', secret), null)
  assert.equal(verifyState(token, Buffer.alloc(32, 2).toString('base64')), null)
  assert.equal(verifyState('garbage', secret), null)
})

  const files = await mcp.listFiles({ space: 'personal' })
  assert.deepEqual(files, { files: [{ id: 'r1', name: 'Meeting' }] })
  assert.equal(calls[0].headers.Authorization, 'Bearer tok')
  assert.equal(calls[1].body.method, 'tools/call')
  assert.equal(calls[1].body.params.name, 'list_files')
})
