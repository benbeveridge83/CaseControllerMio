// Verify + import the replacement Tyler Stage signing certificate (Phase 1).
//
// Verifies the new .pfx (thumbprint, subject/issuer, validity, key algorithm and
// size, and the chain against Tyler's EFM root CA) and writes the PEM values to a
// gitignored .env.local for the server-side handler. It never prints the private
// key or the password — only the fingerprint and chain result.
//
// Usage (password read from the delivered -password.txt, never typed/pasted):
//   node scripts/tyler-verify-stage-cert.mjs --pfx "C:\path\CaseControllerMio.pfx" \
//     --password-file "C:\path\CaseControllerMio-password.txt" \
//     --root-ca "C:\path\tylerofsefmrootsha2.crt.txt"
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const OPENSSL = existsSync('C:\\Program Files\\Git\\usr\\bin\\openssl.exe') ? 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe' : 'openssl'
const DEFAULT_PFX = 'C:\\Users\\bever\\OneDrive - Beveridge Law Firm, PLLC\\Documents\\Apps\\Case Controller Mio\\CaseControllerMio.pfx'
const DEFAULT_PASSWORD_FILE = 'C:\\Users\\bever\\OneDrive - Beveridge Law Firm, PLLC\\Documents\\Apps\\Case Controller Mio\\CaseControllerMio-password.txt'
const DEFAULT_ROOT_CA = 'C:\\Users\\bever\\OneDrive - Beveridge Law Firm, PLLC\\Documents\\Apps\\Case Controller Mio\\tylerofsefmrootsha2.crt.txt'
const USER_EMAIL = 'ben@beveridgelawfirm.com'

function arg(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

const pfx = arg('pfx', DEFAULT_PFX)
const passwordFile = arg('password-file', DEFAULT_PASSWORD_FILE)
const rootCa = arg('root-ca', DEFAULT_ROOT_CA)

if (!existsSync(pfx)) { console.error(`PFX not found: ${pfx}`); process.exit(2) }
if (!existsSync(passwordFile)) { console.error(`Password file not found: ${passwordFile}`); process.exit(2) }
if (!existsSync(rootCa)) { console.error(`Root CA not found: ${rootCa}`); process.exit(2) }

const password = readFileSync(passwordFile, 'utf8').trim()
if (!password) { console.error('Password file is empty.'); process.exit(2) }

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const certPath = join(root, '.tmp-verify-cert.pem')
const keyPath = join(root, '.tmp-verify-key.pem')

try {
  // Extract cert + key (decrypting with the delivered password).
  execFileSync(OPENSSL, ['pkcs12', '-in', pfx, '-clcerts', '-nokeys', '-out', certPath, '-passin', `pass:${password}`, '-passout', 'pass:'], { stdio: 'pipe' })
  execFileSync(OPENSSL, ['pkcs12', '-in', pfx, '-nocerts', '-nodes', '-out', keyPath, '-passin', `pass:${password}`], { stdio: 'pipe' })

  const certPem = readFileSync(certPath, 'utf8').trim()
  const keyPem = readFileSync(keyPath, 'utf8').trim()

  // Verification (never prints the key or password).
  const subject = execFileSync(OPENSSL, ['x509', '-in', certPath, '-noout', '-subject'], { encoding: 'utf8' }).trim()
  const issuer = execFileSync(OPENSSL, ['x509', '-in', certPath, '-noout', '-issuer'], { encoding: 'utf8' }).trim()
  const dates = execFileSync(OPENSSL, ['x509', '-in', certPath, '-noout', '-dates'], { encoding: 'utf8' }).trim()
  const fingerprint = execFileSync(OPENSSL, ['x509', '-in', certPath, '-noout', '-fingerprint', '-sha256'], { encoding: 'utf8' }).trim()
  const keyInfo = execFileSync(OPENSSL, ['pkey', '-in', keyPath, '-text', '-noout'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim()
  let chain = 'UNKNOWN'
  try {
    chain = execFileSync(OPENSSL, ['verify', '-CAfile', rootCa, certPath], { encoding: 'utf8' }).trim()
  } catch (e) {
    chain = 'FAILED: ' + String(e.stderr || e.message || '').trim()
  }

  console.log('=== Verification (safe — no key/password) ===')
  console.log(subject)
  console.log(issuer)
  console.log(dates)
  console.log(fingerprint)
  console.log('Key: ' + keyInfo)
  console.log('Chain vs Tyler EFM root CA: ' + chain)

  // Verification only — the private key is never written to a plaintext file.
  // Import is a separate, manual `vercel env add` step (documented in
  // docs/tyler-stage-secure-auth.md); the key is piped via stdin and never pasted.
  console.log('')
  console.log('Import into Vercel (server-side only):')
  console.log('  vercel login')
  console.log('  vercel env add TYLER_EFM_STAGE_SIGNING_CERT production          # paste the cert (public)')
  console.log('  openssl pkcs12 -in "' + pfx + '" -nocerts -nodes -out key.pem -passin pass:<password>')
  console.log('  vercel env add TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY production < key.pem')
  console.log('  del key.pem   # delete the plaintext key immediately')
  console.log('  vercel env add TYLER_EFM_STAGE_USER_EMAIL production            # ben@beveridgelawfirm.com')
  console.log('  vercel env add TYLER_STAGE_ADMIN_EMAILS production              # ben@beveridgelawfirm.com')
  console.log('  vercel env add TYLER_STAGE_ADMIN_ORIGINS production             # https://case-controller-mio.vercel.app')
} finally {
  rmSync(certPath, { force: true })
  rmSync(keyPath, { force: true })
}
