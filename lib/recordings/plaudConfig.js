// Resolved PLAUD MCP configuration from environment variables. Everything is
// optional and falls back to the documented hosted defaults except the encryption
// key, which is required for secure token storage (fail-closed).

import { PLAUD_MCP } from './plaudMcp.js'

export function plaudConfig(env = process.env) {
  return {
    clientId: String(env.PLAUD_MCP_CLIENT_ID || env.PLAUD_CLIENT_ID || PLAUD_MCP.defaultClientId).trim(),
    clientSecret: String(env.PLAUD_MCP_CLIENT_SECRET || '').trim(),
    scopes: String(env.PLAUD_MCP_SCOPES || PLAUD_MCP.defaultScopes).trim(),
    redirectUri: String(env.PLAUD_MCP_REDIRECT_URI || '').trim(),
    encKey: String(env.RECORDINGS_ENC_KEY || '').trim(),
    authorizationUrl: String(env.PLAUD_MCP_AUTH_URL || PLAUD_MCP.authorizationUrl).trim(),
    tokenUrl: String(env.PLAUD_MCP_TOKEN_URL || PLAUD_MCP.tokenUrl).trim(),
    revokeUrl: String(env.PLAUD_MCP_REVOKE_URL || PLAUD_MCP.revokeUrl).trim(),
  }
}
