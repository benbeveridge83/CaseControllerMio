// One-time certificate bootstrap: export the Tyler Stage signing certificate and
// private key from a PKCS#12 (.pfx) file into PEM, and write them to a
// gitignored `.env.local` so the server-side handler can read them.
//
// This keeps the private key out of the shell history, chat, and source control.
// It never prints the private key — only the certificate fingerprint.
//
// Usage (no arguments uses the known CaseControllerMio.pfx with an empty password):
//   node scripts/tyler-export-stage-cert.mjs
//   node scripts/tyler-export-stage-cert.mjs --pfx "C:\path\to\cert.pfx" --password "secret"
//
// SECURITY: an empty-password .pfx means the private key is unprotected. Treat the
// resulting PEM as sensitive, keep `.env.local` out of git (it is gitignored), and
// request a Tyler-issued replacement with a strong password before production use.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const OPENSSL = existsSync('C:\\Program Files\\Git\\usr\\bin\\openssl.exe')
  ? 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe'
  : 'openssl'
const DEFAULT_PFX = 'C:\\Users\\bever\\OneDrive - Beveridge Law Firm, PLLC\\Documents\\Apps\\Case Controller Mio\\CaseControllerMio.pfx'
const USER_EMAIL = 'ben@beveridgelawfirm.com'

function arg(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

const pfx = arg('pfx', DEFAULT_PFX)
const password = arg('password', '')

if (!existsSync(pfx)) {
  console.error(`PFX not found: ${pfx}`)
  process.exit(2)
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const certPath = join(root, '.tmp-stage-cert.pem')
const keyPath = join(root, '.tmp-stage-key.pem')

try {
  execFileSync(OPENSSL, ['pkcs12', '-in', pfx, '-clcerts', '-nokeys', '-out', certPath, '-passin', `pass:${password}`, '-passout', 'pass:'], { stdio: 'pipe' })
  execFileSync(OPENSSL, ['pkcs12', '-in', pfx, '-nocerts', '-nodes', '-out', keyPath, '-passin', `pass:${password}`], { stdio: 'pipe' })

  const certPem = readFileSync(certPath, 'utf8').trim()
  const keyPem = readFileSync(keyPath, 'utf8').trim()
  if (!certPem.includes('BEGIN CERTIFICATE') || !keyPem.includes('PRIVATE KEY')) {
    throw new Error('Certificate or private key export failed (unexpected PEM).')
  }

  const envLocal = join(root, '.env.local')
  const existing = existsSync(envLocal) ? readFileSync(envLocal, 'utf8') : ''
  const lines = existing.split(/\r?\n/).filter((l) => l && !/^TYLER_EFM_STAGE_SIGNING_(CERT|PRIVATE_KEY|USER_EMAIL)=/.test(l))
  lines.push(`TYLER_EFM_STAGE_SIGNING_CERT="${certPem}"`)
  lines.push(`TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY="${keyPem}"`)
  lines.push(`TYLER_EFM_STAGE_USER_EMAIL="${USER_EMAIL}"`)
  writeFileSync(envLocal, lines.join('\n') + '\n', 'utf8')

  const fingerprint = execFileSync(OPENSSL, ['x509', '-in', certPath, '-noout', '-fingerprint', '-sha256'], { encoding: 'utf8' }).trim()
  console.log('Certificate + private key written to .env.local (gitignored).')
  console.log(fingerprint)
  console.log('')
  console.log('To deploy server-side (production), set the same values with:')
  console.log('  vercel env add TYLER_EFM_STAGE_SIGNING_CERT production')
  console.log('  vercel env add TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY production')
  console.log('  vercel env add TYLER_EFM_STAGE_USER_EMAIL production')
  console.log('and paste the contents of the cert/key PEM files (do not paste them in chat).')
  console.log('')
  console.log('SECURITY: this key is unprotected (empty-password PFX). Request a Tyler-issued replacement with a strong password before production use.')
} finally {
  rmSync(certPath, { force: true })
  rmSync(keyPath, { force: true })
}
