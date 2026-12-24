// PLAUD OAuth callback. Handles GET /api/plaud/callback?code=...&state=...
// (unauthenticated — this is the browser redirect back from PLAUD). Verifies the
// signed state to recover the PKCE code_verifier, exchanges the code, stores the
// tokens server-side (encrypted), then redirects the browser back into Mio.

import { plaudConfig } from '../../lib/recordings/plaudConfig.js'
import { exchangeAuthorizationCode } from '../../lib/recordings/plaudMcp.js'
import { verifyState } from '../../lib/recordings/plaudOauth.js'
import { createPlaudTokenStore } from '../../lib/recordings/plaudTokenStore.js'

export const config = { maxDuration: 60 }

function redirectBase(req) {
  const proto = req.headers?.['x-forwarded-proto'] || 'https'
  const host = req.headers?.host || 'case-controller-mio.vercel.app'
  return `${proto}://${host}`
}

export default async function handler(req, res) {
  const { code, state, error: oauthError, error_description } = req.query || {}
  if (oauthError) {
    return res.redirect(302, `/?plaud=error&reason=${encodeURIComponent(String(oauthError))}`)
  }
  if (!code || !state) {
    return res.status(400).send('Missing authorization code or state.')
  }

  let secret
  try {
    const cfg = plaudConfig()
    secret = cfg.encKey
    const payload = verifyState(String(state), secret)
    if (!payload || !payload.codeVerifier) {
      return res.status(400).send('Invalid or expired authorization state. Please retry connecting PLAUD.')
    }

    const redirectUri = cfg.redirectUri || `${redirectBase(req)}/api/plaud/callback`
    const clientId = payload.clientId || cfg.clientId
    const tokenSet = await exchangeAuthorizationCode({
      tokenUrl: cfg.tokenUrl,
      clientId,
      clientSecret: cfg.clientSecret,
      redirectUri,
      code: String(code),
      codeVerifier: payload.codeVerifier,
    })

    const store = createPlaudTokenStore({ env: process.env })
    await store.save({
      accessToken: tokenSet.access_token,
      refreshToken: tokenSet.refresh_token || '',
      expiresAt: tokenSet.expires_in ? new Date(Date.now() + Number(tokenSet.expires_in) * 1000).toISOString() : null,
      scopes: String(tokenSet.scope || cfg.scopes || '').split(/[\s,]+/).filter(Boolean),
      accountLabel: payload.accountLabel || null,
      clientId,
    })
    return res.redirect(302, '/?plaud=connected')
  } catch (err) {
    return res.redirect(302, `/?plaud=error&reason=${encodeURIComponent(err?.message || 'Connection failed.')}`)
  }
}
