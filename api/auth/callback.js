import pncHandler from '../../lib/pnc.js'
import dropboxSignHandler from '../../lib/dropbox-sign.js'

export const config = { maxDuration: 120 }

export default async function handler(req, res) {
  if(req.query?.integration==='client_portal') { const {default:portalHandler}=await import('../../lib/portal/handler.js');return portalHandler(req,res) }

  if (req.query?.integration === 'document_signatures') {
    const { default: signatures } = await import('../../lib/documentSignatures.js')
    return signatures(req, res)
  }

  if (req.query?.integration === 'tyler_efm') {
    const { default: tylerCallback } = await import('../../lib/efiling/tylerCallbackGateway.js')
    return tylerCallback(req, res)
  }
  if (req.query?.integration === 'tyler_efm_submit') {
    const { default: tylerSubmit } = await import('../../lib/efiling/tylerSubmitApi.js')
    return tylerSubmit(req, res)
  }
  if (req.query?.integration === 'tyler_stage_auth') {
    const { default: tylerStageAuth } = await import('../../lib/efiling/tylerStageAuthHandler.js')
    return tylerStageAuth(req, res)
  }
  if (req.query?.integration === 'tyler_history') {
    const { default: tylerHistory } = await import('../../lib/efiling/tylerHistoryApi.js')
    return tylerHistory(req, res)
  }
  if (req.query?.integration === 'discovery_objections') {
    const { default: discoveryHandler } = await import('../../lib/discovery-objections-handler.js')
    return discoveryHandler(req, res)
  }
  if (['pnc','client_intake'].includes(req.query?.integration)) return pncHandler(req,res)
  if (String(req.query?.integration || '').trim().toLowerCase() === 'dropbox_sign') {
    return dropboxSignHandler(req, res)
  }

  const { code } = req.query;

  if (!code) {
    return res.status(400).json({ error: "No code received" });
  }

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: process.env.CLIO_CLIENT_ID,
    client_secret: process.env.CLIO_CLIENT_SECRET,
    redirect_uri: process.env.CLIO_REDIRECT_URI,
    code,
  });

  const tokenResponse = await fetch("https://app.clio.com/oauth/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });

  const data = await tokenResponse.json();

  if (!tokenResponse.ok) {
    return res.status(tokenResponse.status).json(data);
  }

  res.setHeader(
    "Set-Cookie",
    `clio_access_token=${data.access_token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${data.expires_in}`
  );

  return res.redirect("/#billing");
}
