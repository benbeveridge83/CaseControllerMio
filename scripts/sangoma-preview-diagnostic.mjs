// One-off isolated, read-only diagnostic. Never print raw provider output.
import { readSangomaPreview } from '../lib/recordings/sangomaPreview.js'
import { isIsolatedRecordingsPreview } from '../lib/recordings/previewIsolation.js'
const env = process.env
const report = result => console.log('SANGOMA_PREVIEW_DIAGNOSTIC ' + JSON.stringify(result))
if (env.VERCEL_GIT_COMMIT_REF !== 'feature/sangoma-live-cdr' ||
    !isIsolatedRecordingsPreview(env) || env.SANGOMA_PREVIEW_ENABLED !== '1') {
  report({ok:false,code:'ISOLATION_OR_BRANCH_GUARD'})
} else {
    let networkFailure = null
    const readOnlyFetch = async (url, options) => {
      try { return await fetch(url, options) }
      catch (e) {
        const safe = new Set(['CERT_HAS_EXPIRED','DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN',
          'UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID','UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
          'ECONNREFUSED','ETIMEDOUT','ECONNRESET','ENOTFOUND','EAI_AGAIN','EHOSTUNREACH','ENETUNREACH',
          'UND_ERR_CONNECT_TIMEOUT','UND_ERR_SOCKET','ERR_SSL_WRONG_VERSION_NUMBER'])
        const codes = [e?.code,e?.cause?.code,...(Array.isArray(e?.cause?.errors) ? e.cause.errors.map(x=>x?.code) : [])]
        networkFailure = {stage: url===env.SANGOMA_TOKEN_URL?'token':'graphql',
          code:codes.find(x=>safe.has(x)) || (e?.name==='TimeoutError'?'TIMEOUT':'OTHER_NETWORK_FAILURE')}
        throw e
      }
    }
    try {
      const result = await readSangomaPreview({scope:['*'], date:process.argv[2], env,fetchImpl:readOnlyFetch})
      report({ok:true,date:result.date,calls:result.calls,unverifiedDateCalls:result.unverifiedDateCalls,stats:result.stats})
    } catch (error) {
      const code = typeof error?.code === 'string' && /^SANGOMA_[A-Z_]+$/.test(error.code) ? error.code : 'UNEXPECTED_ERROR'
      report({ok:false,code,networkFailure})
    }
}
