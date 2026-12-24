// PLAUD connection resolver. Wires the token store, automatic refresh, and the
// real MCP adapter. Used by the Recordings API to swap the mock PLAUD adapter for
// the live one once the firm has authorized the account.

import { plaudConfig } from './plaudConfig.js'
import { createPlaudMcpClient, refreshAccessToken, revokeToken } from './plaudMcp.js'
import { createPlaudTokenStore } from './plaudTokenStore.js'
import { createRealPlaudAdapter } from './plaudRealAdapter.js'

const REFRESH_SKEW_MS = 30_000

export function createPlaudConnection(env = process.env) {
  const cfg = plaudConfig(env)
  let store = null

  function tokenStore() {
    if (!store) store = createPlaudTokenStore({ env })
    return store
  }

  async function getAccessToken() {
    let token = await tokenStore().load()
    if (!token?.accessToken) {
      throw Object.assign(new Error('PLAUD is not connected.'), { code: 'PLAUD_NOT_CONNECTED', statusCode: 401 })
    }
    if (token.expiresAt && new Date(token.expiresAt).getTime() - REFRESH_SKEW_MS < Date.now()) {
      if (!token.refreshToken) {
        throw Object.assign(new Error('PLAUD authorization expired — reconnect the account.'), { code: 'PLAUD_REFRESH_MISSING', statusCode: 401 })
      }
      const refreshed = await refreshAccessToken({
        tokenUrl: cfg.tokenUrl, clientId: token.clientId || cfg.clientId, clientSecret: cfg.clientSecret, refreshToken: token.refreshToken,
      })
      await tokenStore().save({
        accessToken: refreshed.access_token,
        refreshToken: refreshed.refresh_token || token.refreshToken,
        expiresAt: refreshed.expires_in ? new Date(Date.now() + Number(refreshed.expires_in) * 1000).toISOString() : token.expiresAt,
        scopes: token.scopes,
        accountLabel: token.accountLabel,
        clientId: token.clientId || cfg.clientId,
      })
      token = await tokenStore().load()
    }
    return token.accessToken
  }

  async function getAdapter() {
    try {
      const token = await tokenStore().load()
      if (!token?.accessToken) return null
      const mcp = createPlaudMcpClient({ getAccessToken })
      return createRealPlaudAdapter({ mcp, accountKey: 'plaud-personal' })
    } catch (err) {
      if (err?.code === 'PLAUD_STORE_NOT_CONFIGURED' || err?.code === 'PLAUD_ENC_KEY_INVALID') return null
      throw err
    }
  }

  async function getStatus() {
    const token = await tokenStore().load().catch(() => null)
    return {
      connected: Boolean(token?.accessToken),
      account: token?.accountLabel || null,
      scopes: token?.scopes || [],
      lastSyncAt: token?.lastSyncAt || null,
      lastError: token?.lastError || null,
    }
  }

  async function disconnect() {
    const token = await tokenStore().load().catch(() => null)
    if (token?.accessToken) {
      try {
        await revokeToken({ revokeUrl: cfg.revokeUrl, clientId: cfg.clientId, clientSecret: cfg.clientSecret, token: token.accessToken })
      } catch { /* revocation is best-effort; still remove local tokens */ }
    }
    await tokenStore().remove()
    return true
  }

  return Object.freeze({ cfg, tokenStore, getAccessToken, getAdapter, getStatus, disconnect })
}
