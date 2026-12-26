import { timingSafeEqual } from 'node:crypto'

const messages = new Map([
  ['test', 'Mio Projects: Your private alert test reached this phone. Reply STOP to opt out.'],
  ['question', 'Mio Projects: A project needs your decision. Open AI Projects in Mio. Reply STOP to opt out.'],
  ['review', 'Mio Projects: A project is ready for review. Open AI Projects in Mio. Reply STOP to opt out.']
])
let nextAllowed = 0

export default async function projectSms(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  const reply = (code,status) => res.status(code).json({status})
  if (req.method !== 'POST') return reply(405,'post_required')
  const { MIO_PROJECT_SMS_TOKEN: token, MIO_PROJECT_SMS_TO: to,
    MIO_TWILIO_ACCOUNT_SID: account, MIO_TWILIO_API_KEY: key,
    MIO_TWILIO_API_SECRET: secret, MIO_TWILIO_SERVICE_SID: service } = process.env
  if (!token || token.length < 32) return reply(503,'disabled')
  const expected = Buffer.from('Bearer '+token)
  const supplied = Buffer.from(String(req.headers.authorization || ''))
  if (supplied.length !== expected.length || !timingSafeEqual(supplied,expected)) return reply(401,'unauthorized')
  const body = messages.get(req.body?.event)
  if (!body || Object.keys(req.body).length !== 1) return reply(400,'invalid_event')
  if (!/^\+1\d{10}$/.test(to) || !/^AC[\da-f]{32}$/i.test(account) ||
      !/^SK[\da-f]{32}$/i.test(key) || !secret || !/^MG[\da-f]{32}$/i.test(service)) return reply(503,'unconfigured')
  // Per-instance guard only. The worker must deduplicate events across runs.
  if (Date.now() < nextAllowed) return reply(429,'cooldown')
  nextAllowed = Date.now()+60000
  try {
    const response = await fetch('https://api.twilio.com/2010-04-01/Accounts/'+account+'/Messages.json',{
      method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Basic '+Buffer.from(key+':'+secret).toString('base64')},
      body:new URLSearchParams({To:to,MessagingServiceSid:service,Body:body})
    })
    if (!response.ok) return reply(502,'provider_error')
    const result = await response.json()
    if (!result.sid || ['failed','undelivered','canceled'].includes(result.status)) return reply(502,'provider_error')
    return reply(202,'accepted')
  } catch {
    return reply(502,'unknown_check_provider_before_retry')
  }
}
