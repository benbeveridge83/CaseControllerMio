// Vercel serverless route: administrator-only Tyler Stage authentication +
// read-only payment-account probe. See lib/efiling/tylerStageAuthHandler.js for
// the security model. Secrets (signing cert + private key) live in Vercel
// server-side environment variables; the Stage password is sent in the POST body
// and is never persisted.
import handler from '../lib/efiling/tylerStageAuthHandler.js'

export const config = { maxDuration: 60 }

export default handler
